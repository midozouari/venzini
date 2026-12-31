// P3-T5 guards and hardening through HTTP, the real Nest app and PostgreSQL (SDD 5.6.1, 6.1.1, 6.1.4):
// - decision table, role × endpoint (start of TC-SEC-01): each cell is 200/204, 401 or 403;
// - decision table, CSRF: method × X-Requested-With → passes or 403 ERR-AUTH-06;
// - boundary values: rate limits per user, per IP, login and plan; the 256 KB body limit;
// - the security headers (Helmet) and CORS staying off.
import type { NestExpressApplication } from '@nestjs/platform-express';
import { formatMessage } from '@venzini/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seed } from '../../prisma/seed-core';
import { DEMO_PASSWORD } from '../support/accounts';
import { createTestApp, resetRateLimits, TestSchema } from '../support/test-app';

const CSRF = { 'X-Requested-With': 'venzini' };
const ECHO = '/api/v1/test-only/echo';

const FORBIDDEN = { error: { code: 'ERR-AUTH-04', message: formatMessage('ERR-AUTH-04') } };
const CSRF_REFUSED = { error: { code: 'ERR-AUTH-06', message: formatMessage('ERR-AUTH-06') } };
const TOO_MANY = { error: { code: 'ERR-API-02', message: formatMessage('ERR-API-02') } };

const schema = new TestSchema();
let app: NestExpressApplication;
let production: NestExpressApplication;
const http = () => request(app.getHttpServer());

beforeAll(async () => {
  await schema.create();
  await seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD });
  app = await createTestApp({ schema });
  production = await createTestApp({ schema, nodeEnv: 'production' });
}, 120_000);

afterAll(async () => {
  await app?.close();
  await production?.close();
  await schema.drop();
});

beforeEach(() => {
  resetRateLimits(app);
});

const ACCOUNTS = { manager: 'sara.m', dispatcher: 'karim.b', admin: 'nadia.a' } as const;
type Caller = 'none' | keyof typeof ACCOUNTS;

/** A fresh session cookie for a role, or no cookie at all. */
async function cookieOf(caller: Caller): Promise<string | undefined> {
  if (caller === 'none') return undefined;
  const res = await http()
    .post('/api/v1/auth/login')
    .set(CSRF)
    .send({ login: ACCOUNTS[caller], password: DEMO_PASSWORD });
  expect(res.status).toBe(200);
  return (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
}

type Endpoint = 'login' | 'logout' | 'me' | 'health' | 'admin-only' | 'no @Roles';

function call(endpoint: Endpoint, cookie: string | undefined) {
  const withCookie = (req: request.Test) => (cookie ? req.set('Cookie', cookie) : req);
  switch (endpoint) {
    case 'login':
      return withCookie(http().post('/api/v1/auth/login').set(CSRF)).send({
        login: 'sara.m',
        password: DEMO_PASSWORD,
      });
    case 'logout':
      return withCookie(http().post('/api/v1/auth/logout').set(CSRF));
    case 'me':
      return withCookie(http().get('/api/v1/me'));
    case 'health':
      return withCookie(http().get('/api/v1/health'));
    case 'admin-only':
      return withCookie(http().get('/api/v1/test-only/guards/admin'));
    case 'no @Roles':
      return withCookie(http().get('/api/v1/test-only/guards/unmarked'));
  }
}

describe('Decision table: role × endpoint (TC-SEC-01, SDD 6.1.1)', () => {
  // Columns: no session, manager, dispatcher, admin.
  const table: Record<Endpoint, [number, number, number, number]> = {
    login: [200, 200, 200, 200],
    logout: [401, 204, 204, 204],
    me: [401, 200, 200, 200],
    health: [200, 200, 200, 200],
    'admin-only': [401, 403, 403, 200],
    'no @Roles': [401, 403, 403, 403],
  };
  const callers: Caller[] = ['none', 'manager', 'dispatcher', 'admin'];
  const cells = Object.entries(table).flatMap(([endpoint, statuses]) =>
    callers.map((caller, i) => ({ endpoint: endpoint as Endpoint, caller, status: statuses[i]! })),
  );

  it.each(cells)('$endpoint as $caller → $status', async ({ endpoint, caller, status }) => {
    const res = await call(endpoint, await cookieOf(caller));
    expect(res.status).toBe(status);
    if (status === 401) expect(res.body.error.code).toBe('ERR-AUTH-05');
    if (status === 403) expect(res.body).toEqual(FORBIDDEN);
  });
});

describe('Decision table: CSRF header (SDD 5.6.1)', () => {
  const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
  const headers = [
    { label: 'missing', value: undefined, passes: false },
    { label: 'venzini', value: 'venzini', passes: true },
    { label: 'Venzini (wrong case)', value: 'Venzini', passes: false },
    { label: 'XMLHttpRequest', value: 'XMLHttpRequest', passes: false },
  ];
  const cells = methods.flatMap((method) =>
    headers.map((h) => ({ method, ...h, passes: method === 'GET' || h.passes })),
  );

  it.each(cells)('$method with $label → passes: $passes', async ({ method, value, passes }) => {
    let req = http()[method.toLowerCase() as 'get'](ECHO);
    if (value !== undefined) req = req.set('X-Requested-With', value);
    const res = await req.send(method === 'GET' ? undefined : { a: 1 });
    if (passes) {
      expect(res.status).toBe(200);
    } else {
      expect(res.status).toBe(403);
      expect(res.body).toEqual(CSRF_REFUSED);
    }
  });

  it('the header name is not case-sensitive', async () => {
    const res = await http().post(ECHO).set('X-REQUESTED-WITH', 'venzini').send({ a: 1 });
    expect(res.status).toBe(200);
  });

  it('login is checked too: no header → 403 ERR-AUTH-06 and no session', async () => {
    const res = await http()
      .post('/api/v1/auth/login')
      .send({ login: 'sara.m', password: DEMO_PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body).toEqual(CSRF_REFUSED);
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('HEAD and OPTIONS are exempt', async () => {
    expect((await http().head('/api/v1/health')).status).toBe(200);
    expect((await http().options(ECHO)).status).toBe(200);
  });
});

describe('Boundary values: rate limits (SDD 5.6.1)', () => {
  it('per user: the 120th request passes, the 121st gets 429 ERR-API-02; another user is unaffected', async () => {
    const sara = await cookieOf('manager');
    for (let i = 1; i <= 120; i++) {
      const res = await http().get('/api/v1/me').set('Cookie', sara!);
      expect(res.status, `request ${i}`).toBe(200);
    }
    const over = await http().get('/api/v1/me').set('Cookie', sara!);
    expect(over.status).toBe(429);
    expect(over.body).toEqual(TOO_MANY);

    const karim = await cookieOf('dispatcher');
    expect((await http().get('/api/v1/me').set('Cookie', karim!)).status).toBe(200);
  });

  it('per IP on public routes: health 120 passes, the 121st gets 429', async () => {
    for (let i = 1; i <= 120; i++) {
      expect((await http().get('/api/v1/health')).status, `request ${i}`).toBe(200);
    }
    const over = await http().get('/api/v1/health');
    expect(over.status).toBe(429);
    expect(over.body).toEqual(TOO_MANY);
  });

  it('a logged-in user is counted by user, not by the shared IP', async () => {
    for (let i = 1; i <= 120; i++) await http().get('/api/v1/health');
    expect((await http().get('/api/v1/health')).status).toBe(429);
    const sara = await cookieOf('manager');
    expect((await http().get('/api/v1/me').set('Cookie', sara!)).status).toBe(200);
  });

  it('plan: 6 per minute per user, the 7th gets 429; the default count is separate', async () => {
    const sara = await cookieOf('manager');
    for (let i = 1; i <= 6; i++) {
      const res = await http().get('/api/v1/test-only/guards/plan').set('Cookie', sara!);
      expect(res.status, `request ${i}`).toBe(200);
    }
    const over = await http().get('/api/v1/test-only/guards/plan').set('Cookie', sara!);
    expect(over.status).toBe(429);
    expect(over.body).toEqual(TOO_MANY);
    expect((await http().get('/api/v1/me').set('Cookie', sara!)).status).toBe(200);
  });

  it('login: 10 per minute per IP, the 11th gets 429, and login does not use the default count', async () => {
    for (let i = 1; i <= 10; i++) {
      const res = await http()
        .post('/api/v1/auth/login')
        .set(CSRF)
        .send({ login: 'nobody.z', password: 'x' });
      expect(res.status, `request ${i}`).toBe(401);
    }
    const over = await http()
      .post('/api/v1/auth/login')
      .set(CSRF)
      .send({ login: 'nobody.z', password: 'x' });
    expect(over.status).toBe(429);
    expect((await http().get('/api/v1/health')).status).toBe(200);
  });
});

describe('Boundary values: JSON body limit 256 KB (262,144 bytes)', () => {
  /** A JSON body of exactly `bytes` bytes: {"pad":"xxx…"}. */
  function bodyOf(bytes: number): string {
    return `{"pad":"${'x'.repeat(bytes - '{"pad":""}'.length)}"}`;
  }

  it('262,144 bytes are accepted', async () => {
    const body = bodyOf(262_144);
    expect(Buffer.byteLength(body)).toBe(262_144);
    const res = await http()
      .post(ECHO)
      .set(CSRF)
      .set('Content-Type', 'application/json')
      .send(body);
    expect(res.status).toBe(200);
  });

  it('262,145 bytes → 413 ERR-VAL-02 "Request body: is too large"', async () => {
    const res = await http()
      .post(ECHO)
      .set(CSRF)
      .set('Content-Type', 'application/json')
      .send(bodyOf(262_145));
    expect(res.status).toBe(413);
    expect(res.body).toEqual({
      error: { code: 'ERR-VAL-02', message: 'Request body: is too large' },
    });
  });
});

describe('Security headers (Helmet, SDD 6.1.4 A05)', () => {
  const paths = ['/api/v1/health', '/api/v1/nope', '/nope'];

  it.each(paths)('%s carries every header and CSP directive (production)', async (path) => {
    const res = await request(production.getHttpServer()).get(path);
    const csp = res.headers['content-security-policy'] as string;
    for (const directive of [
      "default-src 'self'",
      "img-src 'self' data: https://tile.openstreetmap.org",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ]) {
      expect(csp).toContain(directive);
    }
    expect(csp).not.toContain('unsafe-inline');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['strict-transport-security']).toBeUndefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('outside production, the API keeps the strict policy', async () => {
    const res = await http().get('/api/v1/health');
    expect(res.headers['content-security-policy']).not.toContain('unsafe-inline');
  });

  it('outside production, only the Swagger UI gets inline scripts and styles, and it still loads', async () => {
    const res = await http().get('/api/docs');
    expect(res.status).toBe(200);
    expect(res.text).toContain('Swagger UI');
    expect(res.headers['content-security-policy']).toContain("script-src 'self' 'unsafe-inline'");
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
  });
});

describe('CORS stays off (SDD 6.1.4)', () => {
  it('a GET from another origin gets no Access-Control-Allow-Origin', async () => {
    const res = await http().get('/api/v1/health').set('Origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('a preflight gets no Access-Control-Allow-* header', async () => {
    const res = await http()
      .options('/api/v1/auth/login')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'X-Requested-With, Content-Type');
    const allow = Object.keys(res.headers).filter((h) => h.startsWith('access-control-allow-'));
    expect(allow).toEqual([]);
  });
});
