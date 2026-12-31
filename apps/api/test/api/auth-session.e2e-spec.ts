// P3-T4 SessionGuard, API-02 logout and API-03 me through HTTP, the real Nest app and PostgreSQL
// (SDD 5.6.1, 5.6.3, 6.1.1, 6.1.2, NFR-22, NFR-25):
// - state transition: active → used → active; idle → refused; logout → refused; 12 h → refused;
// - boundary values: idle 29:59 / 30:00, last_seen_at written at 60 s but not at 59 s, JWT 12 h;
// - security (tampering): every forged, foreign or ended token → 401 ERR-AUTH-05;
// - decision table: /me for each role → the exact pages and can;
// - gray box: logout revokes the row and clears the cookie; logs carry user_id and role, never the
//   session ID or the token.
import { createHmac, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { decodeJwt, SignJWT } from 'jose';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seed } from '../../prisma/seed-core';
import { FixedClock } from '../../src/testing/fixed-clock';
import { DEMO_PASSWORD } from '../support/accounts';
import { createTestApp, resetRateLimits, TEST_JWT_SECRET, TestSchema } from '../support/test-app';

/** The sample data's demo clock (DEMO_NOW): 02 Nov 2026 08:00 Tunis time. */
const DEMO_NOW = '2026-11-02T07:00:00Z';
const ME = '/api/v1/me';
/** CsrfGuard (P3-T5): every POST carries it. */
const CSRF = { 'X-Requested-With': 'venzini' };
const LOGOUT = '/api/v1/auth/logout';
const EXPIRED = {
  error: { code: 'ERR-AUTH-05', message: 'Your session has expired. Please log in again.' },
};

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
  clock.set(DEMO_NOW);
  resetRateLimits(app);
});

interface Session {
  token: string;
  cookie: string;
  userId: string;
  sid: string;
}

async function loginAs(login: string): Promise<Session> {
  const res = await request(app.getHttpServer())
    .post('/api/v1/auth/login')
    .set('X-Requested-With', 'venzini')
    .send({ login, password: DEMO_PASSWORD });
  expect(res.status).toBe(200);
  const setCookie = (res.headers['set-cookie'] as unknown as string[])[0]!;
  const token = setCookie.slice('vz_session='.length).split(';')[0]!;
  const claims = decodeJwt(token);
  return { token, cookie: `vz_session=${token}`, userId: claims.sub!, sid: String(claims.sid) };
}

function me(cookie?: string) {
  const req = request(app.getHttpServer()).get(ME);
  return cookie === undefined ? req : req.set('Cookie', cookie);
}

function withToken(token: string): string {
  return `vz_session=${token}`;
}

async function lastSeenAt(sid: string): Promise<string> {
  const { rows } = await db.query<{ last_seen_at: Date }>(
    'SELECT last_seen_at FROM session WHERE id = $1',
    [sid],
  );
  return rows[0]!.last_seen_at.toISOString();
}

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

describe('TC-SEC-04 State transition: the life of a session', () => {
  it('active → used → still active', async () => {
    const s = await loginAs('sara.m');
    expect((await me(s.cookie)).status).toBe(200);
    clock.advance(10);
    expect((await me(s.cookie)).status).toBe(200);
    clock.advance(25);
    expect((await me(s.cookie)).status).toBe(200);
  });

  it('active → idle past the limit → refused, and stays refused', async () => {
    const s = await loginAs('sara.m');
    clock.advance(31);
    expect((await me(s.cookie)).body).toEqual(EXPIRED);
    clock.advance(0, 1);
    expect((await me(s.cookie)).status).toBe(401);
  });

  it('active → logout → refused: the same token is reused and gets 401 at once', async () => {
    const s = await loginAs('karim.b');
    expect((await me(s.cookie)).status).toBe(200);
    const out = await request(app.getHttpServer()).post(LOGOUT).set(CSRF).set('Cookie', s.cookie);
    expect(out.status).toBe(204);
    expect((await me(s.cookie)).body).toEqual(EXPIRED);
    // Logging out again with the ended token is refused too.
    expect(
      (await request(app.getHttpServer()).post(LOGOUT).set(CSRF).set('Cookie', s.cookie)).status,
    ).toBe(401);
  });

  it('kept active, a session still ends at 12 hours (JWT exp)', async () => {
    const s = await loginAs('nadia.a');
    for (let i = 1; i <= 35; i += 1) {
      clock.advance(20);
      expect((await me(s.cookie)).status).toBe(200);
    }
    clock.advance(19, 59); // 11:59:59 after login
    expect((await me(s.cookie)).status).toBe(200);
    clock.advance(0, 1); // exactly 12:00:00
    expect((await me(s.cookie)).body).toEqual(EXPIRED);
  });
});

describe('TC-SEC-04 Boundary values: idle limit (SESSION_IDLE_MIN 30) and last_seen_at', () => {
  it('idle 29:59 is allowed', async () => {
    const s = await loginAs('sara.m');
    clock.advance(29, 59);
    expect((await me(s.cookie)).status).toBe(200);
  });

  it('idle 30:00 is refused', async () => {
    const s = await loginAs('sara.m');
    clock.advance(30);
    expect((await me(s.cookie)).body).toEqual(EXPIRED);
  });

  it('last_seen_at is not written at 59 s, and is written at 60 s', async () => {
    const s = await loginAs('karim.b');
    clock.advance(0, 59);
    expect((await me(s.cookie)).status).toBe(200);
    expect(await lastSeenAt(s.sid)).toBe(new Date(DEMO_NOW).toISOString());
    clock.advance(0, 1);
    expect((await me(s.cookie)).status).toBe(200);
    expect(await lastSeenAt(s.sid)).toBe(clock.now().toISOString());
  });

  it('the idle limit counts from the last write: 59 s + 29:59 later is idle 30:58 → refused', async () => {
    const s = await loginAs('karim.b');
    clock.advance(0, 59); // used, but last_seen_at not written
    expect((await me(s.cookie)).status).toBe(200);
    clock.advance(29, 59);
    expect((await me(s.cookie)).status).toBe(401);
  });
});

describe('Security (tampering): every forged, foreign or ended token → 401 ERR-AUTH-05', () => {
  let valid: Session;

  beforeAll(async () => {
    clock.set(DEMO_NOW);
    resetRateLimits(app);
    valid = await loginAs('sara.m');
  });

  function payloadOf(token: string): Record<string, unknown> {
    return JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as Record<
      string,
      unknown
    >;
  }

  async function signHs256(payload: Record<string, unknown>, secret = TEST_JWT_SECRET) {
    return new SignJWT(payload)
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .sign(new TextEncoder().encode(secret));
  }

  it('control: the untouched token works', async () => {
    expect((await me(valid.cookie)).status).toBe(200);
  });

  it('no cookie', async () => {
    expect((await me()).body).toEqual(EXPIRED);
  });

  it('a malformed token', async () => {
    expect((await me(withToken('not-a-jwt'))).body).toEqual(EXPIRED);
  });

  it('alg "none" (no signature)', async () => {
    const forged = `${b64({ alg: 'none', typ: 'JWT' })}.${b64(payloadOf(valid.token))}.`;
    expect((await me(withToken(forged))).body).toEqual(EXPIRED);
  });

  it('another algorithm (HS512) even with the right secret', async () => {
    const head = `${b64({ alg: 'HS512', typ: 'JWT' })}.${b64(payloadOf(valid.token))}`;
    const signature = createHmac('sha512', TEST_JWT_SECRET).update(head).digest('base64url');
    expect((await me(withToken(`${head}.${signature}`))).body).toEqual(EXPIRED);
  });

  it('signed with the wrong secret', async () => {
    const forged = await signHs256(payloadOf(valid.token), 'a-wrong-secret-of-32-characters!!');
    expect((await me(withToken(forged))).body).toEqual(EXPIRED);
  });

  it('payload changed (role → admin) with the original signature', async () => {
    const [head, , signature] = valid.token.split('.');
    const forged = `${head}.${b64({ ...payloadOf(valid.token), role: 'admin' })}.${signature}`;
    expect((await me(withToken(forged))).body).toEqual(EXPIRED);
  });

  it('a well-signed token with an unknown sid', async () => {
    const forged = await signHs256({ ...payloadOf(valid.token), sid: randomUUID() });
    expect((await me(withToken(forged))).body).toEqual(EXPIRED);
  });

  it('a well-signed token with a sid that is not a UUID', async () => {
    const forged = await signHs256({ ...payloadOf(valid.token), sid: "x' OR 1=1 --" });
    expect((await me(withToken(forged))).body).toEqual(EXPIRED);
  });

  it("a well-signed token pairing one user's sub with another user's sid", async () => {
    const karim = await loginAs('karim.b');
    const forged = await signHs256({ ...payloadOf(karim.token), sub: valid.userId });
    expect((await me(withToken(forged))).body).toEqual(EXPIRED);
  });

  it('a revoked sid (after logout)', async () => {
    const s = await loginAs('nadia.a');
    await request(app.getHttpServer()).post(LOGOUT).set(CSRF).set('Cookie', s.cookie);
    expect((await me(s.cookie)).body).toEqual(EXPIRED);
  });

  it('a session of an account deactivated after login', async () => {
    const s = await loginAs('youssef.t');
    expect((await me(s.cookie)).status).toBe(200);
    await db.query("UPDATE app_user SET status = 'inactive' WHERE id = $1", [s.userId]);
    try {
      expect((await me(s.cookie)).body).toEqual(EXPIRED);
    } finally {
      await db.query("UPDATE app_user SET status = 'active' WHERE id = $1", [s.userId]);
    }
  });

  it('public endpoints still answer without a session', async () => {
    expect((await request(app.getHttpServer()).get('/api/v1/health')).status).toBe(200);
  });
});

describe('Decision table: GET /me for each role (SDD 5.6.3, 6.1.1)', () => {
  it.each([
    {
      login: 'sara.m',
      role: 'manager',
      // The SDD 5.6.3 example.
      pages: ['network', 'forecast', 'resources', 'planner', 'approvals', 'stations', 'history'],
      can: {
        edit_plan: true,
        decide: true,
        save_resources: false,
        record_trips: false,
        manage_users: false,
        manage_stations: true,
      },
    },
    {
      login: 'karim.b',
      role: 'dispatcher',
      pages: ['resources', 'trips', 'warehouse-forecast', 'history'],
      can: {
        edit_plan: false,
        decide: false,
        save_resources: true,
        record_trips: true,
        manage_users: false,
        manage_stations: false,
      },
    },
    {
      login: 'nadia.a',
      role: 'admin',
      pages: ['users', 'stations', 'history'],
      can: {
        edit_plan: false,
        decide: false,
        save_resources: false,
        record_trips: false,
        manage_users: true,
        manage_stations: true,
      },
    },
  ])('$role ($login) → its pages and can', async ({ login, role, pages, can }) => {
    const s = await loginAs(login);
    const res = await me(s.cookie);
    expect(res.status).toBe(200);
    const { rows } = await db.query<{ full_name: string }>(
      'SELECT full_name FROM app_user WHERE id = $1',
      [s.userId],
    );
    expect(res.body).toEqual({
      user: { id: s.userId, full_name: rows[0]!.full_name, role },
      pages,
      can,
    });
  });
});

describe('Gray box: logout, and what the logs hold (NFR-25)', () => {
  it('logout sets revoked_at and clears vz_session with the same flags', async () => {
    const s = await loginAs('sara.m');
    clock.advance(5);
    const res = await request(app.getHttpServer()).post(LOGOUT).set(CSRF).set('Cookie', s.cookie);
    expect(res.status).toBe(204);
    expect(res.text).toBe('');
    const cleared = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('vz_session='),
    )!;
    const attributes = cleared.split(';').map((a) => a.trim());
    expect(attributes[0]).toBe('vz_session=');
    expect(attributes).toEqual(
      expect.arrayContaining(['Path=/api', 'HttpOnly', 'Secure', 'SameSite=Strict']),
    );
    expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/);
    const { rows } = await db.query<{ revoked_at: Date | null }>(
      'SELECT revoked_at FROM session WHERE id = $1',
      [s.sid],
    );
    expect(rows[0]!.revoked_at?.toISOString()).toBe(clock.now().toISOString());
  });

  it('log lines carry user_id and role, but never the session ID or the token', async () => {
    const s = await loginAs('karim.b');
    logLines.length = 0;
    await me(s.cookie);
    await request(app.getHttpServer()).get('/api/v1/nope').set('Cookie', s.cookie);
    await request(app.getHttpServer()).post(LOGOUT).set(CSRF).set('Cookie', s.cookie);
    await me(s.cookie); // refused: no identity on that line

    const lines = logLines.map((l) => JSON.parse(l) as Record<string, unknown>);
    const meLines = lines.filter((l) => l.route === ME && l.msg === 'request completed');
    expect(meLines).toHaveLength(2);
    expect(meLines[0]).toMatchObject({ user_id: s.userId, role: 'dispatcher', status: 200 });
    expect(meLines[1]).toMatchObject({ user_id: null, role: null, status: 401 });
    const logout = lines.find((l) => l.route === LOGOUT && l.msg === 'request completed');
    expect(logout).toMatchObject({ user_id: s.userId, role: 'dispatcher', status: 204 });

    const all = logLines.join('\n');
    expect(all).not.toContain(s.sid);
    expect(all).not.toContain(s.token);
    expect(all).not.toContain(s.token.split('.')[2]!);
    expect(all).not.toContain('vz_session=');
  });
});
