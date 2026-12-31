// P3-T5 security log (OBS-L3) and login alerts, gray box (TC-SEC-06; SDD 6.3, SRS 14.4, 15.8, NFR-25):
// each security event is written with the right `event`, level and fields; the three alerts fire at
// `fatal`; and across every captured log line there is no password, token, session ID, cookie or typed
// login text.
import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { decodeJwt, SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seed } from '../../prisma/seed-core';
import { FixedClock } from '../../src/testing/fixed-clock';
import { DEMO_PASSWORD } from '../support/accounts';
import { createTestApp, resetRateLimits, TEST_JWT_SECRET, TestSchema } from '../support/test-app';

const WRONG_PASSWORD = 'wrong-PASSWORD-typed-123';
/** A distinctive typed login that must never appear in a log line. */
const TYPED_LOGIN = 'typed-login-SECRET-xyz';
const DEMO_NOW = '2026-11-02T07:00:00Z';
const CSRF = { 'X-Requested-With': 'venzini' };

const schema = new TestSchema();
const clock = new FixedClock(DEMO_NOW);
const logLines: string[] = [];
/** Every token and session ID handed out, to check none was logged. */
const secrets: string[] = [];
let app: NestExpressApplication;
const http = () => request(app.getHttpServer());

beforeAll(async () => {
  await schema.create();
  await seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD });
  app = await createTestApp({ schema, clock, logLines });
}, 120_000);

afterAll(async () => {
  await app?.close();
  await schema.drop();
});

beforeEach(() => {
  clock.set(DEMO_NOW);
  resetRateLimits(app);
});

interface SecurityLine {
  level: string;
  log: string;
  event: string;
  alert?: boolean;
  context?: string;
  correlation_id?: string;
  [field: string]: unknown;
}

/** The OBS-L3 lines written since `from`. */
function securityLines(from = 0): SecurityLine[] {
  return logLines
    .slice(from)
    .map((line) => JSON.parse(line) as SecurityLine)
    .filter((line) => line.log === 'OBS-L3');
}

/** The single line of one event written since `from`. */
function only(event: string, from: number): SecurityLine {
  const lines = securityLines(from).filter((l) => l.event === event);
  expect(lines, event).toHaveLength(1);
  return lines[0]!;
}

function login(name: string, password: string) {
  return http().post('/api/v1/auth/login').set(CSRF).send({ login: name, password });
}

async function loginAs(name: string): Promise<{ cookie: string; userId: string }> {
  const res = await login(name, DEMO_PASSWORD);
  expect(res.status).toBe(200);
  const token = (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!.slice(11);
  const claims = decodeJwt(token);
  secrets.push(token, token.split('.')[2]!, String(claims.sid));
  return { cookie: `vz_session=${token}`, userId: claims.sub! };
}

/** Fields every security line carries, whatever the event. */
function expectCommon(line: SecurityLine): void {
  expect(line.context).toBe('Security');
  expect(line.correlation_id).toBeTruthy();
}

describe('TC-SEC-06 Gray box: each security event (OBS-L3)', () => {
  it('login.success: info, user_id, role, ip', async () => {
    const from = logLines.length;
    const { userId } = await loginAs('sara.m');
    const line = only('login.success', from);
    expectCommon(line);
    expect(line).toMatchObject({ level: 'info', user_id: userId, role: 'manager' });
    expect(line.ip).toEqual(expect.any(String));
  });

  it('login.failure for an unknown login: info, known_login false, no user_id', async () => {
    const from = logLines.length;
    expect((await login(TYPED_LOGIN, WRONG_PASSWORD)).status).toBe(401);
    const line = only('login.failure', from);
    expect(line).toMatchObject({ level: 'info', known_login: false, reason: 'bad_credentials' });
    expect(line).not.toHaveProperty('user_id');
  });

  it('login.failure for a wrong password: user_id of the account', async () => {
    const from = logLines.length;
    await login('leila.k', WRONG_PASSWORD);
    const line = only('login.failure', from);
    expect(line).toMatchObject({ level: 'info', reason: 'bad_credentials' });
    expect(line.user_id).toEqual(expect.any(String));
  });

  it('login.failure for a deactivated account: reason inactive', async () => {
    const from = logLines.length;
    expect((await login('omar.b', DEMO_PASSWORD)).body.error.code).toBe('ERR-AUTH-02');
    expect(only('login.failure', from)).toMatchObject({ level: 'info', reason: 'inactive' });
  });

  it('login.locked_refused: warn, with the minutes left (seeded lock)', async () => {
    const from = logLines.length;
    expect((await login('rania.m', DEMO_PASSWORD)).body.error.code).toBe('ERR-AUTH-03');
    const line = only('login.locked_refused', from);
    expect(line).toMatchObject({ level: 'warn', retry_after_min: 12 });
    expect(line.user_id).toEqual(expect.any(String));
  });

  it('login.lockout: warn at the 5th failure, with locked_until', async () => {
    const from = logLines.length;
    for (let i = 0; i < 5; i++) await login('youssef.t', WRONG_PASSWORD);
    const line = only('login.lockout', from);
    expect(line).toMatchObject({ level: 'warn', locked_until: '2026-11-02T07:15:00.000Z' });
    expect(line.user_id).toEqual(expect.any(String));
  });

  it('access.forbidden: warn, user_id, role, method, route', async () => {
    const { cookie, userId } = await loginAs('sara.m');
    const from = logLines.length;
    expect((await http().get('/api/v1/test-only/guards/admin').set('Cookie', cookie)).status).toBe(
      403,
    );
    expect(only('access.forbidden', from)).toMatchObject({
      level: 'warn',
      user_id: userId,
      role: 'manager',
      method: 'GET',
      route: '/api/v1/test-only/guards/admin',
    });
  });

  it('csrf.refused: warn, method, route, ip', async () => {
    const from = logLines.length;
    expect((await http().post('/api/v1/auth/logout')).status).toBe(403);
    const line = only('csrf.refused', from);
    expect(line).toMatchObject({
      level: 'warn',
      user_id: null,
      method: 'POST',
      route: '/api/v1/auth/logout',
    });
    expect(line.ip).toEqual(expect.any(String));
  });

  it('session.expired: info, reason idle', async () => {
    const { cookie, userId } = await loginAs('karim.b');
    clock.advance(31);
    const from = logLines.length;
    expect((await http().get('/api/v1/me').set('Cookie', cookie)).status).toBe(401);
    expect(only('session.expired', from)).toMatchObject({
      level: 'info',
      reason: 'idle',
      user_id: userId,
      route: '/api/v1/me',
    });
  });

  it('session.expired: info, reason max_lifetime (past the 12 h exp)', async () => {
    const sub = randomUUID();
    const issued = Math.floor(new Date(DEMO_NOW).getTime() / 1000) - 13 * 3600;
    const token = await new SignJWT({ role: 'manager', sid: randomUUID() })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(sub)
      .setIssuedAt(issued)
      .setExpirationTime(issued + 12 * 3600)
      .sign(new TextEncoder().encode(TEST_JWT_SECRET));
    secrets.push(token);
    const from = logLines.length;
    expect((await http().get('/api/v1/me').set('Cookie', `vz_session=${token}`)).status).toBe(401);
    expect(only('session.expired', from)).toMatchObject({
      level: 'info',
      reason: 'max_lifetime',
      user_id: sub,
    });
  });

  it.each([
    { reason: 'missing', cookie: undefined, level: 'info' },
    { reason: 'invalid', cookie: 'vz_session=not.a.token', level: 'warn' },
  ])('session.refused: reason $reason at $level', async ({ reason, cookie, level }) => {
    const from = logLines.length;
    const req = http().get('/api/v1/me');
    expect((await (cookie ? req.set('Cookie', cookie) : req)).status).toBe(401);
    expect(only('session.refused', from)).toMatchObject({ level, reason, user_id: null });
  });

  it('logout, then session.refused with reason revoked when the token is reused', async () => {
    const { cookie, userId } = await loginAs('nadia.a');
    let from = logLines.length;
    expect((await http().post('/api/v1/auth/logout').set(CSRF).set('Cookie', cookie)).status).toBe(
      204,
    );
    expect(only('logout', from)).toMatchObject({ level: 'info', user_id: userId, role: 'admin' });
    from = logLines.length;
    await http().get('/api/v1/me').set('Cookie', cookie);
    expect(only('session.refused', from)).toMatchObject({
      level: 'warn',
      reason: 'revoked',
      user_id: userId,
    });
  });
});

describe('Gray box: the three login alerts at fatal (SRS 14.4, 15.8)', () => {
  // Runs last in this file: it locks three seeded accounts. Two hours later than the other tests, so their
  // failures and lockouts are outside every window.
  it('3 lockouts in an hour, 5 different logins and 20 failures from one IP', async () => {
    clock.advance(120);
    const from = logLines.length;
    const fail = async (name: string, times: number) => {
      for (let i = 0; i < times; i++) {
        if (i % 9 === 0) resetRateLimits(app);
        await login(name, WRONG_PASSWORD);
      }
    };
    const alerts = () => securityLines(from).filter((l) => l.alert === true);

    await fail('youssef.t', 5);
    await fail('leila.k', 5);
    expect(alerts()).toEqual([]);
    await fail('karim.b', 5); // 3rd lockout, 15 failures, 3 logins
    expect(alerts().map((a) => a.event)).toEqual(['alert.repeated_lockouts']);

    await fail(`${TYPED_LOGIN}-1`, 1);
    await fail(`${TYPED_LOGIN}-2`, 1); // 5 different logins, 17 failures
    await fail(`${TYPED_LOGIN}-2`, 3); // 20 failures
    expect(alerts().map((a) => a.event)).toEqual([
      'alert.repeated_lockouts',
      'alert.ip_many_logins',
      'alert.ip_failures',
    ]);

    for (const alert of alerts()) {
      expect(alert.level).toBe('fatal');
      expectCommon(alert);
    }
    expect(only('alert.repeated_lockouts', from)).toMatchObject({ count: 3, window_min: 60 });
    expect(only('alert.ip_many_logins', from)).toMatchObject({ count: 5, window_min: 15 });
    expect(only('alert.ip_failures', from)).toMatchObject({ count: 20, window_min: 15 });
    expect(only('alert.ip_failures', from).ip).toEqual(expect.any(String));
    expect(only('alert.repeated_lockouts', from)).not.toHaveProperty('ip');
  });
});

describe('TC-SEC-06 Gray box: nothing secret in any log line (NFR-25)', () => {
  it('no password, token, JWT signature, session ID, cookie or typed login text', () => {
    expect(logLines.length).toBeGreaterThan(50);
    expect(secrets.length).toBeGreaterThan(5);
    const all = logLines.join('\n');
    for (const secret of [DEMO_PASSWORD, WRONG_PASSWORD, 'vz_session=', ...secrets]) {
      expect(all).not.toContain(secret);
    }
    expect(all.toLowerCase()).not.toContain(TYPED_LOGIN.toLowerCase());
  });
});
