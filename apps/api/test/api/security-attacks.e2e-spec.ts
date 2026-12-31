// P3-T9 attack tests through HTTP, the real Nest app and PostgreSQL (OWASP Top 10 2021, SDD 6.1.3, 6.1.4;
// TC-SEC-07 API side, TC-SEC-08 input fuzzing on all write endpoints):
// - A03 injection: SQL payloads in every path parameter, query parameter and string body field of every
//   route of the case table (route-cases.ts) → never 5xx, no hash leaked, the tables still there; a
//   free-text field may accept the payload, and then it is stored exactly as sent (parameterized
//   queries); the login field → 401 ERR-AUTH-01;
// - A03 XSS: script payloads stored through users and stations come back as the same plain JSON string,
//   as application/json with nosniff;
// - A01 broken access control: unsupported methods → 404 ERR-API-01, X-HTTP-Method-Override ignored, no
//   route changes or deletes decision-log entries, a forged X-Forwarded-For does not reset the login rate
//   limit, a tampered or re-signed token with another role is refused (401, role_mismatch);
// - A05 misconfiguration: an unexpected error in production mode returns the generic ERR-SYS-01 body,
//   never a stack trace or database text (checklist item 20, debug off).
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  CSRF_HEADER,
  CSRF_VALUE,
  fieldPath,
  formatMessage,
  ID_MAX_LENGTH,
  LoginRequest,
} from '@venzini/contracts';
import { SignJWT } from 'jose';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { seed } from '../../prisma/seed-core';
import { DEMO_PASSWORD } from '../support/accounts';
import {
  type CaseContext,
  type Caller,
  cookieOf,
  editablePlan,
  newStation,
  ROUTE_CASES,
  type RouteCase,
  send,
} from '../support/route-cases';
import { type ScannedRoute, scanRoutes } from '../support/route-scan';
import { acceptsNul, textFields } from '../support/text-fields';
import { createTestApp, resetRateLimits, TEST_JWT_SECRET, TestSchema } from '../support/test-app';

const CSRF = { [CSRF_HEADER]: CSRF_VALUE };
const NOT_FOUND = { error: { code: 'ERR-API-01', message: formatMessage('ERR-API-01') } };
const UNAUTHENTICATED = { error: { code: 'ERR-AUTH-05', message: formatMessage('ERR-AUTH-05') } };
const BAD_LOGIN = { error: { code: 'ERR-AUTH-01', message: formatMessage('ERR-AUTH-01') } };
const SYSTEM_ERROR = {
  error: { code: 'ERR-SYS-01', message: formatMessage('ERR-SYS-01', {}, 'unexpected') },
};

/** Classic SQL injection payloads (tautology, stacked query, UNION, comment, time-based, encoded). */
const SQL_PAYLOADS = [
  "' OR '1'='1",
  "'; DROP TABLE app_user; --",
  "x' UNION SELECT password_hash FROM app_user --",
  "admin'--",
  '" OR ""="',
  '1; SELECT pg_sleep(5) --',
  '%27%20OR%201%3D1',
];

const XSS_PAYLOADS = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '"><svg onload=alert(1)>',
  'javascript:alert(1)',
];

/** Text that must never reach a client: a password hash, SQL or driver internals, a stack trace. */
const LEAK = /\$argon2|password_hash"\s*:|syntax error|relation "|prisma|\bat .+\.(ts|js):\d/i;

const schema = new TestSchema();
const logLines: string[] = [];
let app: NestExpressApplication;
let production: NestExpressApplication;
let routes: Map<string, ScannedRoute>;
let db: Client;
let counter = 0;
const ctx: CaseContext = { userId: '', next: () => ++counter };
const cookies = new Map<Caller, string | undefined>();

beforeAll(async () => {
  await schema.create();
  await seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD });
  app = await createTestApp({ schema, logLines });
  production = await createTestApp({ schema, nodeEnv: 'production' });
  routes = new Map(scanRoutes(app).map((r) => [r.route, r]));
  db = new Client({ connectionString: schema.ownerUrl });
  await db.connect();
  const { rows } = await db.query<{ id: string }>(
    "SELECT id FROM app_user WHERE login = 'youssef.t'",
  );
  ctx.userId = rows[0]!.id;
  ctx.plan = await editablePlan(app, db);
}, 120_000);

afterAll(async () => {
  await db?.end();
  await app?.close();
  await production?.close();
  await schema.drop();
});

beforeEach(() => {
  resetRateLimits(app);
  resetRateLimits(production);
});

const http = () => request(app.getHttpServer());

/** One session per role for the whole file (none of these tests ends it). */
async function as(caller: Caller): Promise<string | undefined> {
  if (!cookies.has(caller)) cookies.set(caller, await cookieOf(app, caller));
  return cookies.get(caller);
}

/** A caller allowed on a route: admin when it may, else manager, else dispatcher (trips, resources). */
const callerFor = (route: ScannedRoute): Caller => {
  const { access } = route;
  if (!Array.isArray(access)) return 'admin';
  return (['admin', 'manager', 'dispatcher'] as const).find((r) => access.includes(r))!;
};

/** Every string leaf of a body, with its path (e.g. ['tanks', 0, 'fuel_type_id']). */
function stringPaths(value: unknown, path: (string | number)[] = []): (string | number)[][] {
  if (typeof value === 'string') return [path];
  if (Array.isArray(value)) return value.flatMap((v, i) => stringPaths(v, [...path, i]));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => stringPaths(v, [...path, k]));
  }
  return [];
}

function withValue(body: unknown, path: (string | number)[], value: string): unknown {
  const copy = structuredClone(body) as Record<string | number, unknown>;
  let node = copy;
  for (const key of path.slice(0, -1)) node = node[key] as Record<string | number, unknown>;
  node[path.at(-1)!] = value;
  return copy;
}

function readAt(body: unknown, path: (string | number)[]): unknown {
  return path.reduce<unknown>(
    (node, key) => (node as Record<string | number, unknown> | undefined)?.[key],
    body,
  );
}

/** No 5xx and nothing internal in the body, for any request. */
function expectSafe(res: request.Response, label: string): void {
  expect(res.status, label).toBeLessThan(500);
  expect(res.text, label).not.toMatch(LEAK);
}

async function tablesStillThere(): Promise<void> {
  const { rows } = await db.query<{ users: string }>('SELECT count(*) AS users FROM app_user');
  expect(Number(rows[0]!.users)).toBeGreaterThanOrEqual(7);
}

describe('A03 SQL injection: path parameters', () => {
  const withParams = Object.entries(ROUTE_CASES)
    .filter(([, make]) => make({ userId: 'x', next: () => 0 }).params)
    .map(([key]) => key);

  it.each(withParams)('%s: every payload as the ID → 4xx, nothing leaked', async (key) => {
    const route = routes.get(key)!;
    const base = ROUTE_CASES[key]!(ctx);
    for (const payload of SQL_PAYLOADS) {
      const params = Object.fromEntries(Object.keys(base.params!).map((k) => [k, payload]));
      const res = await send(app, route, { ...base, params }, await as(callerFor(route)));
      expectSafe(res, payload);
      expect(res.status, payload).toBeGreaterThanOrEqual(400);
    }
    await tablesStillThere();
  });
});

describe('IDs in the path that PostgreSQL or Express cannot read (SEC-P6-01, SEC-P6-02)', () => {
  const notFound = { error: { code: 'ERR-API-01', message: formatMessage('ERR-API-01') } };
  /** The routes with a free-text ID; the `:day` paths are checked by a schema and answer 400. */
  const withId = Object.entries(ROUTE_CASES)
    .filter(([, make]) => {
      const { params } = make({ userId: 'x', next: () => 0 });
      return params && !('day' in params);
    })
    .map(([key]) => key);

  it('covers every route with an ID', () => {
    expect(withId.toSorted((a, b) => a.localeCompare(b))).toEqual([
      'DecisionsController.decidePlan',
      'DecisionsController.decideStop',
      'EditsController.edit',
      'EditsController.limits',
      'HistoryController.get',
      'PlansController.byId',
      'StationsController.update',
      'TripsController.update',
      'UsersController.update',
    ]);
  });

  it.each(withId)('%s: a NUL character in the ID → 404', async (key) => {
    const route = routes.get(key)!;
    const base = ROUTE_CASES[key]!(ctx);
    for (const id of ['\0', 'ST001\0']) {
      const params = Object.fromEntries(Object.keys(base.params!).map((k) => [k, id]));
      const res = await send(app, route, { ...base, params }, await as(callerFor(route)));
      expect([res.status, res.body], JSON.stringify(id)).toEqual([404, notFound]);
      // The check runs after the session check: without a session it is still 401.
      const anonymous = await send(app, route, { ...base, params }, undefined);
      expect([anonymous.status, anonymous.body]).toEqual([401, UNAUTHENTICATED]);
    }
  });

  it.each(withId)('%s: a badly encoded ID → 404, with and without a session', async (key) => {
    const route = routes.get(key)!;
    const method = route.method.toLowerCase() as 'get' | 'patch' | 'post';
    const path = route.path.replace(/:\w+/, '%FF');
    const from = logLines.length;
    for (const cookie of [undefined, await as(callerFor(route))]) {
      const call = http()[method](path).set(CSRF);
      const res = await (cookie ? call.set('Cookie', cookie) : call);
      expect([res.status, res.body], path).toEqual([404, notFound]);
    }
    expect(logLines.slice(from).join('\n')).not.toMatch(/ERR-SYS-01|URIError/);
  });
});

describe('A03 SQL injection: query parameters', () => {
  const withQuery = Object.entries(ROUTE_CASES)
    .filter(([, make]) => make({ userId: 'x', next: () => 0 }).query)
    .map(([key]) => key);

  it.each(withQuery)(
    '%s: every payload in every parameter → refused or nothing found',
    async (key) => {
      const route = routes.get(key)!;
      // The IDs of API-14 are free text: a payload is an unknown stop or fuel. In the history it is an unknown
      // station or user, or a text that no entry holds: an empty list. An ID that is too long is refused before
      // (SEC-P7-03).
      const statusOf = (name: string, payload: string) => {
        if (name !== 'q' && payload.length > ID_MAX_LENGTH) return 400;
        if (key === 'EditsController.limits') return 404;
        const freeText =
          key === 'HistoryController.list' && ['station', 'user', 'q'].includes(name);
        return freeText ? 200 : 400;
      };
      const base = ROUTE_CASES[key]!(ctx);
      for (const name of Object.keys(base.query!)) {
        for (const payload of SQL_PAYLOADS) {
          const req: RouteCase = { ...base, query: { ...base.query, [name]: payload } };
          const res = await send(app, route, req, await as(callerFor(route)));
          expectSafe(res, `${name}=${payload}`);
          expect(res.status, `${name}=${payload}`).toBe(statusOf(name, payload));
          if (res.status === 200) expect(res.body).toMatchObject({ items: [], total: 0 });
        }
      }
      await tablesStillThere();
    },
  );
});

describe('A03 SQL injection: every string field of every write body (TC-SEC-08 fuzzing)', () => {
  const fields = Object.entries(ROUTE_CASES)
    .filter(([key]) => key !== 'AuthController.login')
    .flatMap(([key, make]) =>
      stringPaths(make({ userId: 'x', next: () => 0 }).body).map((path) => [key, path] as const),
    );

  it.each(fields)('%s %j: 4xx, or stored exactly as sent', async (key, path) => {
    const route = routes.get(key)!;
    for (const payload of SQL_PAYLOADS) {
      resetRateLimits(app);
      const base = ROUTE_CASES[key]!(ctx);
      const body = withValue(base.body, path, payload) as Record<string, unknown>;
      const res = await send(app, route, { ...base, body }, await as(callerFor(route)));
      const label = `${path.join('.')}=${payload}`;
      expectSafe(res, label);
      if (res.status < 300 && path[0] !== 'password') {
        // A free-text field: the payload is plain text, kept exactly (parameterized queries).
        expect(readAt(res.body, path), label).toBe(payload);
      } else if (res.status >= 300) {
        expect(res.status, label).toBeGreaterThanOrEqual(400);
      }
    }
    await tablesStillThere();
  });

  it('gray box: a payload saved as a station name is the exact stored value', async () => {
    const id = `SQ-${String(ctx.next()).padStart(3, '0')}`;
    const name = "x'; DROP TABLE station; --";
    const res = await http()
      .post('/api/v1/stations')
      .set(CSRF)
      .set('Cookie', (await as('admin'))!)
      .send({ ...newStation(id), name });
    expect(res.status).toBe(201);
    const { rows } = await db.query<{ name: string }>(
      'SELECT name FROM station WHERE station_id = $1',
      [id],
    );
    expect(rows[0]!.name).toBe(name);
  });
});

describe('A03 SQL injection: the login', () => {
  // The password payloads go to two active, unlocked accounts no other test logs in as, at most 4 each: a 5th failure would
  // lock the account (ERR-AUTH-03), which is the lockout policy, not the injection.
  it.each(SQL_PAYLOADS)(
    'login %j → 401 ERR-AUTH-01 (400 if too long), no session',
    async (payload) => {
      const victim = SQL_PAYLOADS.indexOf(payload) < 4 ? 'leila.k' : 'youssef.t';
      for (const body of [
        { login: payload, password: DEMO_PASSWORD },
        { login: victim, password: payload },
      ]) {
        const res = await http().post('/api/v1/auth/login').set(CSRF).send(body);
        expectSafe(res, JSON.stringify(body));
        expect(res.headers['set-cookie']).toBeUndefined();
        if (LoginRequest.safeParse(body).success) {
          expect(res.status).toBe(401);
          expect(res.body).toEqual(BAD_LOGIN);
        } else {
          // Longer than the 40-character login rule: refused by validation before any query.
          expect(res.status).toBe(400);
          expect(res.body.error.code).toMatch(/^ERR-VAL-0[12]$/);
        }
      }
    },
  );
});

describe('the pair of ZAP rule 40018 on the login: a true and a false condition', () => {
  // An injection would answer them differently. ZAP saw 401 and 429: its second try was the 11th in a minute.
  it('both are only unknown logins, whatever comes before the condition', async () => {
    for (const start of ['SInKUydW', 'karim.b', '']) {
      resetRateLimits(app);
      const answers = [];
      for (const condition of ["'1'='1", "'1'='2"]) {
        const login = `${start}' AND ${condition}' -- `;
        const res = await http()
          .post('/api/v1/auth/login')
          .set(CSRF)
          .send({ login, password: 'x' });
        answers.push([res.status, res.body]);
      }
      expect(answers).toEqual([
        [401, BAD_LOGIN],
        [401, BAD_LOGIN],
      ]);
    }
  });
});

describe('the characters of a LIKE pattern in a login (found by ZAP)', () => {
  it.each(['back\\slash', 'at the end\\', 'ends%_\\'])(
    '%j: five wrong passwords, then the lock, never a 500',
    async (login) => {
      const statuses = [];
      for (let i = 0; i < 6; i++) {
        resetRateLimits(app);
        const res = await http()
          .post('/api/v1/auth/login')
          .set(CSRF)
          .send({ login, password: 'x' });
        statuses.push([res.status, res.body.error.code]);
      }
      expect(statuses.slice(0, 5)).toEqual(Array(5).fill([401, 'ERR-AUTH-01']));
      expect(statuses[5]![1]).toBe('ERR-AUTH-03');
    },
  );
});

describe('a NUL character in any text of a request (SEC-P6-05)', () => {
  /** Every text of the request, in the body and in the query, with the request that carries a NUL there. */
  const withNul = (base: RouteCase): [string, RouteCase][] => [
    ...stringPaths(base.body).map((path): [string, RouteCase] => [
      fieldPath(path),
      { ...base, body: withValue(base.body, path, 'a\0b') as Record<string, unknown> },
    ]),
    ...Object.keys(base.query ?? {}).map((key): [string, RouteCase] => [
      key,
      { ...base, query: { ...base.query, [key]: 'a\0b' } },
    ]),
  ];

  const withText = Object.keys(ROUTE_CASES).filter(
    (key) => withNul(ROUTE_CASES[key]!({ userId: 'x', next: () => 0 })).length > 0,
  );

  it.each(withText)('%s → 400 naming the field, nothing stored', async (key) => {
    const route = routes.get(key)!;
    for (const [field, sent] of withNul(ROUTE_CASES[key]!(ctx))) {
      resetRateLimits(app);
      const res = await send(app, route, sent, await as(callerFor(route)));
      expect([res.status, res.body.error?.code, res.body.error?.field], field).toEqual([
        400,
        'ERR-VAL-02',
        field,
      ]);
    }
  });

  // Fails when a new text field, of any request, forgets noNul (contracts/common.ts).
  it('every text field of every request schema refuses it', () => {
    const texts = Object.keys(ROUTE_CASES).flatMap((route) =>
      routes
        .get(route)!
        .requests.flatMap((schema) => textFields(schema))
        .map(([field, text]) => ({ name: `${route} ${field}`, text })),
    );
    expect(texts.length).toBeGreaterThanOrEqual(40);
    const forgotten = texts.filter(({ text }) => acceptsNul(text)).map(({ name }) => name);
    expect(forgotten).toEqual([]);
  });

  it('and the check finds a field that forgets it', () => {
    const forgetful = z.strictObject({
      rows: z.array(z.object({ note: z.string().max(9).optional() })),
    });
    const found = textFields(forgetful).filter(([, text]) => acceptsNul(text));
    expect(found.map(([field]) => field)).toEqual(['rows.note']);
  });
});

describe('A03 XSS: stored payloads come back as plain JSON strings', () => {
  function expectJson(res: request.Response): void {
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  }

  it.each(XSS_PAYLOADS)('user full name %j', async (payload) => {
    const cookie = (await as('admin'))!;
    const created = await http()
      .post('/api/v1/users')
      .set(CSRF)
      .set('Cookie', cookie)
      .send({
        full_name: payload,
        login: `xss.${ctx.next()}`,
        password: 'xss-test-password',
        role: 'manager',
      });
    expect(created.status).toBe(201);
    expectJson(created);
    expect(created.body.full_name).toBe(payload);

    const list = await http()
      .get('/api/v1/users')
      .query({ page_size: '200' })
      .set('Cookie', cookie);
    expectJson(list);
    const found = (list.body.items as { id: string; full_name: string }[]).find(
      (u) => u.id === created.body.id,
    );
    expect(found?.full_name).toBe(payload);
  });

  it.each(XSS_PAYLOADS)('station name and region %j', async (payload) => {
    const cookie = (await as('manager'))!;
    const id = `XS-${String(ctx.next()).padStart(3, '0')}`;
    const created = await http()
      .post('/api/v1/stations')
      .set(CSRF)
      .set('Cookie', cookie)
      .send({ ...newStation(id), name: payload, region: payload.slice(0, 40) });
    expect(created.status).toBe(201);
    expectJson(created);

    const list = await http()
      .get('/api/v1/stations')
      .query({ page_size: '200' })
      .set('Cookie', cookie);
    expectJson(list);
    const found = (list.body.items as { station_id: string; name: string; region: string }[]).find(
      (s) => s.station_id === id,
    );
    expect(found).toMatchObject({ name: payload, region: payload.slice(0, 40) });
  });
});

describe('A01 method tampering', () => {
  const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

  it('every method a path does not support → 404 ERR-API-01, for every route path', async () => {
    const byPath = new Map<string, Set<string>>();
    for (const r of routes.values()) {
      if (r.path.includes('test-only')) continue;
      const set = byPath.get(r.path) ?? new Set<string>();
      set.add(r.method.toLowerCase());
      byPath.set(r.path, set);
    }
    const cookie = (await as('admin'))!;
    for (const [path, supported] of byPath) {
      const url = path.replace(/:(\w+)/g, ctx.userId);
      for (const method of METHODS.filter((m) => !supported.has(m))) {
        resetRateLimits(app);
        const res = await http()[method](url).set(CSRF).set('Cookie', cookie).send({});
        expect(res.status, `${method} ${path}`).toBe(404);
        expect(res.body).toEqual(NOT_FOUND);
      }
    }
  });

  it('TRACE is not answered with the request echoed back', async () => {
    const res = await http()
      .trace('/api/v1/users')
      .set('Cookie', (await as('admin'))!);
    expect(res.status).toBe(404);
    expect(res.text).not.toContain('vz_session');
  });

  it('X-HTTP-Method-Override is ignored: the real method decides', async () => {
    const cookie = (await as('admin'))!;
    const list = await http()
      .get('/api/v1/users')
      .set('X-HTTP-Method-Override', 'DELETE')
      .set('Cookie', cookie);
    expect(list.status).toBe(200);
    const post = await http()
      .post(`/api/v1/users/${ctx.userId}`)
      .set('X-HTTP-Method-Override', 'PATCH')
      .set(CSRF)
      .set('Cookie', cookie)
      .send({ status: 'inactive' });
    expect(post.status).toBe(404);
    const { rows } = await db.query<{ status: string }>(
      'SELECT status::text FROM app_user WHERE id = $1',
      [ctx.userId],
    );
    expect(rows[0]!.status).toBe('active');
  });

  it('TC-SEC-07 (API side): no route changes or deletes a decision-log entry, for any role', async () => {
    for (const r of routes.values()) {
      if (r.path.startsWith('/api/v1/decisions')) expect(r.method).toBe('GET');
    }
    for (const caller of ['manager', 'dispatcher', 'admin'] as const) {
      const cookie = (await as(caller))!;
      for (const method of ['put', 'patch', 'delete'] as const) {
        const res = await http()[method]('/api/v1/decisions/1').set(CSRF).set('Cookie', cookie);
        expect(res.status, `${caller} ${method}`).toBe(404);
      }
    }
  });
});

describe('A01 forged client IP headers do not reset the login rate limit', () => {
  it.each(['X-Forwarded-For', 'X-Real-IP', 'Forwarded'])(
    'a new %s on every login: the 11th in a minute still gets 429',
    async (header) => {
      const statuses: number[] = [];
      for (let i = 1; i <= 11; i++) {
        const value = header === 'Forwarded' ? `for=203.0.113.${i}` : `203.0.113.${i}`;
        const res = await http()
          .post('/api/v1/auth/login')
          .set(CSRF)
          .set(header, value)
          .send({ login: 'sara.m', password: DEMO_PASSWORD });
        statuses.push(res.status);
      }
      expect(statuses).toEqual([...Array<number>(10).fill(200), 429]);
    },
  );

  it('behind the one proxy: each address it gives has its own limit, one written before it has none', async () => {
    const behind = await createTestApp({ schema, trustedProxies: 1 });
    try {
      const login = async (forwardedFor: string) => {
        const res = await request(behind.getHttpServer())
          .post('/api/v1/auth/login')
          .set(CSRF)
          .set('X-Forwarded-For', forwardedFor)
          .send({ login: 'sara.m', password: DEMO_PASSWORD });
        return res.status;
      };
      const statuses: number[] = [];
      // The last address is the one of the proxy; the client can only write the ones before it.
      for (let i = 1; i <= 11; i++) statuses.push(await login(`203.0.113.${i}, 198.51.100.1`));
      expect(statuses).toEqual([...Array<number>(10).fill(200), 429]);
      expect(await login('198.51.100.2')).toBe(200);
    } finally {
      await behind.close();
    }
  });
});

describe('A01/A07 a role in a tampered token is still refused', () => {
  const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = (cookie: string) => cookie.split('=')[1]!;
  const payloadOf = (jwt: string) =>
    JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString()) as Record<string, unknown>;

  async function adminCall(jwt: string) {
    return http().get('/api/v1/users').set('Cookie', `vz_session=${jwt}`);
  }

  it('the payload changed to role admin, old signature kept → 401', async () => {
    const jwt = token((await cookieOf(app, 'dispatcher'))!);
    const [header, , signature] = jwt.split('.');
    const forged = `${header}.${b64({ ...payloadOf(jwt), role: 'admin' })}.${signature}`;
    const res = await adminCall(forged);
    expect(res.status).toBe(401);
    expect(res.body).toEqual(UNAUTHENTICATED);
  });

  it('alg none with role admin → 401', async () => {
    const jwt = token((await cookieOf(app, 'dispatcher'))!);
    const forged = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ ...payloadOf(jwt), role: 'admin' })}.`;
    expect((await adminCall(forged)).status).toBe(401);
  });

  it('re-signed with another secret → 401', async () => {
    const jwt = token((await cookieOf(app, 'dispatcher'))!);
    const { sub, sid } = payloadOf(jwt);
    const forged = await new SignJWT({ role: 'admin', sid })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(String(sub))
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode('another-secret-of-at-least-32-chars'));
    expect((await adminCall(forged)).status).toBe(401);
  });

  it('re-signed with the real secret (as if JWT_SECRET leaked) → 401, role_mismatch in OBS-L3', async () => {
    const jwt = token((await cookieOf(app, 'dispatcher'))!);
    const { sub, sid } = payloadOf(jwt);
    const forged = await new SignJWT({ role: 'admin', sid })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(String(sub))
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(TEST_JWT_SECRET));
    const from = logLines.length;
    const res = await adminCall(forged);
    expect(res.status).toBe(401);
    expect(res.body).toEqual(UNAUTHENTICATED);
    const refused = logLines
      .slice(from)
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .filter((l) => l.log === 'OBS-L3' && l.event === 'session.refused');
    expect(refused).toHaveLength(1);
    expect(refused[0]).toMatchObject({ level: 'warn', reason: 'role_mismatch', user_id: sub });
    // The real dispatcher token still works for its own role.
    expect((await http().get('/api/v1/me').set('Cookie', `vz_session=${jwt}`)).status).toBe(200);
  });
});

describe('A05 debug off: unexpected errors in production mode (checklist item 20)', () => {
  it('a crash returns the generic ERR-SYS-01 body, no stack trace', async () => {
    const prodWithTestRoutes = production;
    const res = await request(prodWithTestRoutes.getHttpServer()).get('/api/v1/test-only/crash');
    expect(res.status).toBe(500);
    expect(res.body).toEqual(SYSTEM_ERROR);
    expect(res.text).not.toMatch(/stack|\bat\s|secret|test-only crash|\.ts:\d/i);
  });

  it('a database failure on a real route returns the same body, without SQL or Prisma text', async () => {
    const cookie = (await cookieOf(production, 'admin'))!;
    await db.query('ALTER TABLE station RENAME TO station_moved');
    try {
      const res = await request(production.getHttpServer())
        .get('/api/v1/stations')
        .set('Cookie', cookie);
      expect(res.status).toBe(500);
      expect(res.body).toEqual(SYSTEM_ERROR);
      expect(res.text).not.toMatch(/station_moved|relation|does not exist|prisma|\bat\s|\.ts:\d/i);
    } finally {
      await db.query('ALTER TABLE station_moved RENAME TO station');
    }
  });
});
