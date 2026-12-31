// P3-T3 API-01 POST /auth/login through HTTP, the real Nest app and PostgreSQL (SDD 5.6.3, 6.1.2, SEQ-01):
// - decision table: every login outcome → status, code, cookie set or not, session row or not;
// - boundary values: login and password lengths, and the 10/min per IP rate limit;
// - gray box: the session row, the JWT claims, the cookie flags, and no token or password in the response
//   body or the logs (NFR-25).
import { compareText } from '@venzini/contracts';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { jwtVerify } from 'jose';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seed } from '../../prisma/seed-core';
import { FixedClock } from '../../src/testing/fixed-clock';
import { DEMO_PASSWORD } from '../support/accounts';
import { createTestApp, resetRateLimits, TEST_JWT_SECRET, TestSchema } from '../support/test-app';

/** The sample data's demo clock (DEMO_NOW): 02 Nov 2026 08:00 Tunis time. */
const DEMO_NOW = '2026-11-02T07:00:00Z';
const LOGIN = '/api/v1/auth/login';
const TWELVE_HOURS_S = 12 * 60 * 60;

const schema = new TestSchema();
const clock = new FixedClock(DEMO_NOW);
const logLines: string[] = [];
let app: NestExpressApplication;
let db: Client;

beforeAll(async () => {
  await schema.create();
  await seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD });
  app = await createTestApp({ schema, clock, logLines });
  db = new Client({ connectionString: schema.ownerUrl });
  await db.connect();
}, 120_000);

afterAll(async () => {
  await db?.end();
  await app?.close();
  await schema.drop();
});

beforeEach(() => {
  resetRateLimits(app);
});

it('wrong passwords sent together: 5 are checked, then the login is locked (SEC-P8-02)', async () => {
  const from = logLines.length;
  const all = await Promise.all(
    Array.from({ length: 10 }, () => login({ login: 'KARIM.b', password: 'wrong-password' })),
  );
  const codes = all.map((r) => (r.body as { error: { code: string } }).error.code);
  expect(codes.filter((c) => c === 'ERR-AUTH-01')).toHaveLength(5);
  expect(codes.filter((c) => c === 'ERR-AUTH-03')).toHaveLength(5);
  expect(logLines.slice(from).filter((l) => l.includes('"login.lockout"'))).toHaveLength(1);
  await db.query(`UPDATE app_user SET locked_until = NULL WHERE login = 'karim.b'`);
  await db.query(`DELETE FROM login_attempt WHERE lower(login) = 'karim.b'`);
});

function login(body: unknown, userAgent = 'Venzini API test') {
  return request(app.getHttpServer())
    .post(LOGIN)
    .set('X-Requested-With', 'venzini')
    .set('User-Agent', userAgent)
    .send(body as object);
}

/** The vz_session Set-Cookie header, or undefined. */
function sessionCookie(res: request.Response): string | undefined {
  const raw = res.headers['set-cookie'] as unknown;
  const cookies = Array.isArray(raw) ? (raw as string[]) : [];
  return cookies.find((c) => c.startsWith('vz_session='));
}

function tokenOf(cookie: string): string {
  return cookie.slice('vz_session='.length).split(';')[0]!;
}

async function sessionCount(login: string): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM session s JOIN app_user u ON u.id = s.user_id
      WHERE lower(u.login) = lower($1)`,
    [login],
  );
  return rows[0]?.n ?? 0;
}

describe('Decision table: login outcomes', () => {
  // Conditions: account exists · active · locked · password right → action.
  it.each([
    { rule: 'R1 valid', login: 'sara.m', password: DEMO_PASSWORD, status: 200, code: null },
    {
      rule: 'R2 wrong password',
      login: 'youssef.t',
      password: 'wrong password',
      status: 401,
      code: 'ERR-AUTH-01',
    },
    {
      rule: 'R3 unknown login',
      login: 'nobody.x',
      password: DEMO_PASSWORD,
      status: 401,
      code: 'ERR-AUTH-01',
    },
    {
      rule: 'R4 locked (right password)',
      login: 'rania.m',
      password: DEMO_PASSWORD,
      status: 401,
      code: 'ERR-AUTH-03',
    },
    {
      rule: 'R5 inactive, right password',
      login: 'omar.b',
      password: DEMO_PASSWORD,
      status: 401,
      code: 'ERR-AUTH-02',
    },
    {
      rule: 'R6 inactive, wrong password',
      login: 'omar.b',
      password: 'wrong password',
      status: 401,
      code: 'ERR-AUTH-01',
    },
  ])('$rule → $status $code', async ({ login: name, password, status, code }) => {
    const before = await sessionCount(name);
    const res = await login({ login: name, password });
    expect(res.status).toBe(status);
    if (code === null) {
      expect(sessionCookie(res)).toBeDefined();
      expect(await sessionCount(name)).toBe(before + 1);
    } else {
      expect(res.body.error.code).toBe(code);
      expect(sessionCookie(res)).toBeUndefined();
      expect(await sessionCount(name)).toBe(before);
    }
  });

  it('R2 and R3 give the very same body, so a response never shows which logins exist', async () => {
    const wrong = await login({ login: 'youssef.t', password: 'wrong password' });
    const unknown = await login({ login: 'nobody.y', password: 'wrong password' });
    expect(wrong.body).toEqual(unknown.body);
    expect(wrong.body).toEqual({
      error: { code: 'ERR-AUTH-01', message: 'Login or password is incorrect.' },
    });
  });

  it('R4 says how many minutes are left in details.retry_after_min (seeded lock: 12 min)', async () => {
    const res = await login({ login: 'rania.m', password: DEMO_PASSWORD });
    expect(res.body.error).toEqual({
      code: 'ERR-AUTH-03',
      message: 'Too many attempts. Try again in 12 minutes.',
      details: { retry_after_min: 12 },
    });
  });

  it.each([
    ['sara.m', 'manager', '/network'],
    ['karim.b', 'dispatcher', '/resources'],
    ['nadia.a', 'admin', '/admin'],
  ])(
    'R1 for %s (%s): the SDD body with home %s and idle_timeout_min 30',
    async (name, role, home) => {
      const res = await login({ login: name, password: DEMO_PASSWORD });
      expect(res.status).toBe(200);
      expect(Object.keys(res.body).sort(compareText)).toEqual(['home', 'idle_timeout_min', 'user']);
      expect(res.body).toMatchObject({ user: { role }, home, idle_timeout_min: 30 });
      expect(Object.keys(res.body.user).sort(compareText)).toEqual(['full_name', 'id', 'role']);
    },
  );
});

describe('Boundary values: field lengths (login 3–40, password 1–200)', () => {
  it.each([
    ['login', 2, 400],
    ['login', 3, 401],
    ['login', 40, 401],
    ['login', 41, 400],
  ])('%s of %i characters → %i', async (_, length, status) => {
    const res = await login({ login: 'u'.repeat(length), password: 'any password' });
    expect(res.status).toBe(status);
    if (status === 400) {
      expect(res.body.error.code).toMatch(/^ERR-VAL-0[12]$/);
      expect(res.body.error.field).toBe('login');
    } else {
      // Past validation: an unknown login.
      expect(res.body.error.code).toBe('ERR-AUTH-01');
    }
  });

  it.each([
    ['password', 0, 400],
    ['password', 1, 401],
    ['password', 200, 401],
    ['password', 201, 400],
  ])('%s of %i characters → %i', async (_, length, status) => {
    const res = await login({ login: 'leila.k', password: 'p'.repeat(length) });
    expect(res.status).toBe(status);
    if (status === 400) {
      expect(res.body.error.code).toMatch(/^ERR-VAL-0[12]$/);
      expect(res.body.error.field).toBe('password');
    } else {
      expect(res.body.error.code).toBe('ERR-AUTH-01');
    }
    expect(sessionCookie(res)).toBeUndefined();
  });

  it('a missing field and an extra field are refused with the field named', async () => {
    const missing = await login({ login: 'sara.m' });
    expect(missing.status).toBe(400);
    expect(missing.body.error.field).toBe('password');
    const extra = await login({ login: 'sara.m', password: DEMO_PASSWORD, role: 'admin' });
    expect(extra.status).toBe(400);
    expect(sessionCookie(extra)).toBeUndefined();
  });
});

describe('Boundary values: rate limit 10 per minute per IP', () => {
  it('the 10th request is allowed, the 11th gets 429 ERR-API-02', async () => {
    // Invalid bodies still count: the limit is checked before validation.
    for (let i = 1; i <= 9; i += 1) {
      expect((await login({ login: 'x', password: '' })).status).toBe(400);
    }
    const tenth = await login({ login: 'sara.m', password: DEMO_PASSWORD });
    expect(tenth.status).toBe(200);
    const eleventh = await login({ login: 'sara.m', password: DEMO_PASSWORD });
    expect(eleventh.status).toBe(429);
    expect(eleventh.body).toEqual({
      error: { code: 'ERR-API-02', message: 'Too many requests. Please wait a moment.' },
    });
    expect(sessionCookie(eleventh)).toBeUndefined();
  });

  it('the limit counts login only: other endpoints still answer after it is reached', async () => {
    for (let i = 1; i <= 11; i += 1) await login({ login: 'x', password: '' });
    expect((await request(app.getHttpServer()).get('/api/v1/health')).status).toBe(200);
  });
});

describe('Gray box: session row, JWT, cookie, and no secrets in the body or the logs', () => {
  let res: request.Response;
  let cookie: string;
  let token: string;

  beforeAll(async () => {
    resetRateLimits(app);
    logLines.length = 0;
    res = await login({ login: 'karim.b', password: DEMO_PASSWORD }, 'Gray box browser');
    cookie = sessionCookie(res)!;
    token = tokenOf(cookie);
    // A failed login too, so its log lines are scanned as well.
    await login({ login: 'karim.b', password: `${DEMO_PASSWORD}-wrong` });
  });

  async function claims() {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(TEST_JWT_SECRET), {
      algorithms: ['HS256'],
      currentDate: clock.now(),
    });
    return payload;
  }

  it('the JWT payload holds only sub, role and sid, plus iat and exp 12 hours apart', async () => {
    const payload = await claims();
    expect(Object.keys(payload).sort(compareText)).toEqual(['exp', 'iat', 'role', 'sid', 'sub']);
    expect(payload).toMatchObject({ sub: res.body.user.id, role: 'dispatcher' });
    expect(payload.exp! - payload.iat!).toBe(TWELVE_HOURS_S);
  });

  it('the session row exists: the sid, the user, the demo-clock time, the IP and the browser', async () => {
    const { sid } = await claims();
    const { rows } = await db.query<{
      user_id: string;
      last_seen_at: Date;
      revoked_at: Date | null;
      ip: string | null;
      user_agent: string | null;
    }>(
      'SELECT user_id, last_seen_at, revoked_at, host(ip) AS ip, user_agent FROM session WHERE id = $1',
      [sid],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      user_id: res.body.user.id,
      revoked_at: null,
      user_agent: 'Gray box browser',
    });
    expect(rows[0]!.last_seen_at.toISOString()).toBe(new Date(DEMO_NOW).toISOString());
    expect(rows[0]!.ip).toMatch(/127\.0\.0\.1|::1/);
  });

  it('the cookie has every flag: HttpOnly, Secure, SameSite=Strict, Path=/api, Max-Age 12 h', () => {
    const attributes = cookie
      .split(';')
      .slice(1)
      .map((a) => a.trim());
    expect(attributes).toEqual(
      expect.arrayContaining([
        'HttpOnly',
        'Secure',
        'SameSite=Strict',
        'Path=/api',
        `Max-Age=${TWELVE_HOURS_S}`,
      ]),
    );
  });

  it('the response body holds neither the token nor the password', () => {
    const body = JSON.stringify(res.body);
    expect(body).not.toContain(token);
    expect(body).not.toContain(DEMO_PASSWORD);
    expect(body).not.toMatch(/token|jwt/i);
  });

  it('no log line holds the token, the cookie or the password (NFR-25)', () => {
    expect(logLines.length).toBeGreaterThan(0);
    const logs = logLines.join('\n');
    expect(logs).toContain('request completed');
    expect(logs).not.toContain(token);
    expect(logs).not.toContain('vz_session=');
    expect(logs).not.toContain(DEMO_PASSWORD);
  });
});
