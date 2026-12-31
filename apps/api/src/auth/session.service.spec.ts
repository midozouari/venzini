// P3-T3 SessionService and AuthService.login (SDD 6.1.2, ADR-06, API-01): the session row, the JWT
// claims and lifetime (gray box), and the API-01 body for each role (equivalence partitioning).
import { compareText } from '@venzini/contracts';
import { decodeProtectedHeader, jwtVerify } from 'jose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../core/config/config.schema';
import { VenziniError } from '../core/errors/venzini-error';
import { FixedClock } from '../testing/fixed-clock';
import { RecordingSecurityLog } from '../testing/recording-security-log';
import { AuthService } from './auth.service';
import { LoginAlerts } from './login-alerts';
import type { LoginAttemptRepository } from './login-attempt.repository';
import type { PasswordHasher } from './password-hasher';
import type { NewSessionRow, SessionRepository, StoredSession } from './session.repository';
import { SessionRefused, SessionService, type VerifiedUser } from './session.service';

const SECRET = 'unit-test-jwt-secret-of-32-chars';
const NOW = '2026-11-02T07:00:00Z';
const config = { jwtSecret: SECRET, sessionIdleMin: 30 } as AppConfig;
const SARA: VerifiedUser = {
  id: '6f1c0000-0000-4000-8000-000000000001',
  fullName: 'Sara M.',
  role: 'manager',
};

class MemorySessions {
  readonly rows: NewSessionRow[] = [];
  readonly state = new Map<string, StoredSession>();
  touches = 0;

  create(row: NewSessionRow): Promise<void> {
    this.rows.push(row);
    this.state.set(row.id, {
      userId: row.userId,
      lastSeenAt: row.at,
      revokedAt: null,
      user: { fullName: 'Sara M.', status: 'active', role: 'manager' },
    });
    return Promise.resolve();
  }

  find(id: string): Promise<StoredSession | null> {
    const found = this.state.get(id);
    return Promise.resolve(found ? { ...found, user: { ...found.user } } : null);
  }

  touch(id: string, at: Date): Promise<void> {
    this.touches += 1;
    this.state.get(id)!.lastSeenAt = at;
    return Promise.resolve();
  }

  revoke(id: string, at: Date): Promise<void> {
    const found = this.state.get(id);
    if (found && !found.revokedAt) found.revokedAt = at;
    return Promise.resolve();
  }
}

let sessions: MemorySessions;
let clock: FixedClock;
let service: SessionService;

beforeEach(() => {
  sessions = new MemorySessions();
  clock = new FixedClock(NOW);
  service = new SessionService(sessions as unknown as SessionRepository, clock, config);
});

async function claimsOf(token: string) {
  const { payload } = await jwtVerify(token, new TextEncoder().encode(SECRET), {
    algorithms: ['HS256'],
    currentDate: clock.now(),
  });
  return payload;
}

describe('SessionService.start (gray box)', () => {
  it('stores one session row with the user, the time, the IP and the browser', async () => {
    const started = await service.start(SARA, { ip: '192.0.2.10', userAgent: 'Test browser' });
    expect(sessions.rows).toEqual([
      {
        id: started.sessionId,
        userId: SARA.id,
        at: new Date(NOW),
        ip: '192.0.2.10',
        userAgent: 'Test browser',
      },
    ]);
  });

  it('the JWT is HS256 and holds only sub, role and sid (plus iat and exp)', async () => {
    const started = await service.start(SARA);
    expect(decodeProtectedHeader(started.token)).toEqual({ alg: 'HS256', typ: 'JWT' });
    const claims = await claimsOf(started.token);
    expect(Object.keys(claims).sort(compareText)).toEqual(['exp', 'iat', 'role', 'sid', 'sub']);
    expect(claims).toMatchObject({ sub: SARA.id, role: 'manager', sid: started.sessionId });
    expect(started.token).not.toContain('Sara');
  });

  it('lives 12 hours: exp − iat is 43,200 s and the cookie Max-Age matches', async () => {
    const started = await service.start(SARA);
    const claims = await claimsOf(started.token);
    expect(claims.iat).toBe(Date.parse(NOW) / 1000);
    expect(claims.exp! - claims.iat!).toBe(12 * 60 * 60);
    expect(started.maxAgeMs).toBe(12 * 60 * 60 * 1000);
  });

  it('boundary: valid 1 s before 12 hours, refused at 12 hours', async () => {
    const started = await service.start(SARA);
    clock.advance(12 * 60 - 1, 59);
    await expect(claimsOf(started.token)).resolves.toBeDefined();
    clock.advance(0, 1);
    await expect(claimsOf(started.token)).rejects.toThrow();
  });

  it('a token signed with another secret does not verify', async () => {
    const other = new SessionService(sessions as unknown as SessionRepository, clock, {
      jwtSecret: 'another-secret-also-32-characters',
    } as AppConfig);
    await expect(claimsOf((await other.start(SARA)).token)).rejects.toThrow();
  });

  it('cuts a long user agent to 200 characters and stores a missing IP as null', async () => {
    await service.start(SARA, { userAgent: 'x'.repeat(250) });
    expect(sessions.rows[0]?.userAgent).toHaveLength(200);
    expect(sessions.rows[0]?.ip).toBeNull();
  });

  it('every session gets its own ID', async () => {
    const a = await service.start(SARA);
    const b = await service.start(SARA);
    expect(a.sessionId).not.toBe(b.sessionId);
  });
});

describe('AuthService.login', () => {
  function authWith(verify: () => Promise<VerifiedUser>): AuthService {
    const auth = new AuthService(
      {} as LoginAttemptRepository,
      {} as PasswordHasher,
      clock,
      service,
      config,
      new RecordingSecurityLog(),
      new LoginAlerts(clock, new RecordingSecurityLog()),
    );
    vi.spyOn(auth, 'verifyCredentials').mockImplementation(verify);
    return auth;
  }

  it.each([
    ['manager', '/network'],
    ['dispatcher', '/resources'],
    ['admin', '/admin'],
  ] as const)('equivalence partitioning: a %s goes home to %s', async (role, home) => {
    const result = await authWith(() => Promise.resolve({ ...SARA, role })).login('sara.m', 'pw');
    expect(result.body).toEqual({
      user: { id: SARA.id, full_name: 'Sara M.', role },
      home,
      idle_timeout_min: 30,
    });
  });

  it('a refused login starts no session', async () => {
    const auth = authWith(() => Promise.reject(new VenziniError('ERR-AUTH-01')));
    await expect(auth.login('sara.m', 'wrong')).rejects.toMatchObject({ code: 'ERR-AUTH-01' });
    expect(sessions.rows).toEqual([]);
  });

  it('idle_timeout_min comes from SESSION_IDLE_MIN', async () => {
    const auth = new AuthService(
      {} as LoginAttemptRepository,
      {} as PasswordHasher,
      clock,
      service,
      { ...config, sessionIdleMin: 45 },
      new RecordingSecurityLog(),
      new LoginAlerts(clock, new RecordingSecurityLog()),
    );
    vi.spyOn(auth, 'verifyCredentials').mockResolvedValue(SARA);
    expect((await auth.login('sara.m', 'pw')).body.idle_timeout_min).toBe(45);
  });
});

describe('SessionService.authenticate (state transition and boundary values)', () => {
  async function codeOf(token: string | undefined): Promise<string> {
    try {
      await service.authenticate(token);
      return 'ok';
    } catch (error) {
      if (error instanceof VenziniError) return error.code;
      throw error;
    }
  }

  it('a valid session gives the caller: ID, name, role and session ID', async () => {
    const started = await service.start(SARA);
    expect(await service.authenticate(started.token)).toEqual({
      id: SARA.id,
      fullName: 'Sara M.',
      role: 'manager',
      sessionId: started.sessionId,
    });
  });

  it('no token → ERR-AUTH-05', async () => {
    expect(await codeOf(undefined)).toBe('ERR-AUTH-05');
    expect(await codeOf('')).toBe('ERR-AUTH-05');
  });

  it('idle 29:59 → ok; idle 30:00 → ERR-AUTH-05', async () => {
    const a = await service.start(SARA);
    clock.advance(29, 59);
    expect(await codeOf(a.token)).toBe('ok');
    const b = await service.start(SARA);
    clock.advance(30);
    expect(await codeOf(b.token)).toBe('ERR-AUTH-05');
  });

  it('SESSION_IDLE_MIN sets the limit: 45 min allows 44:59', async () => {
    const longer = new SessionService(sessions as unknown as SessionRepository, clock, {
      ...config,
      sessionIdleMin: 45,
    });
    const started = await longer.start(SARA);
    clock.advance(44, 59);
    await expect(longer.authenticate(started.token)).resolves.toBeDefined();
  });

  it('last_seen_at: no write at 59 s, one write at 60 s', async () => {
    const started = await service.start(SARA);
    clock.advance(0, 59);
    await service.authenticate(started.token);
    expect(sessions.touches).toBe(0);
    clock.advance(0, 1);
    await service.authenticate(started.token);
    expect(sessions.touches).toBe(1);
    expect(sessions.state.get(started.sessionId)?.lastSeenAt).toEqual(clock.now());
  });

  it('active → end() → ERR-AUTH-05; a second end() keeps the first revocation time', async () => {
    const started = await service.start(SARA);
    await service.end(started.sessionId);
    const firstRevocation = sessions.state.get(started.sessionId)?.revokedAt;
    clock.advance(1);
    await service.end(started.sessionId);
    expect(sessions.state.get(started.sessionId)?.revokedAt).toEqual(firstRevocation);
    expect(await codeOf(started.token)).toBe('ERR-AUTH-05');
  });

  it('a deactivated account → ERR-AUTH-05', async () => {
    const started = await service.start(SARA);
    sessions.state.get(started.sessionId)!.user.status = 'inactive';
    expect(await codeOf(started.token)).toBe('ERR-AUTH-05');
  });

  it('a session row of another user → ERR-AUTH-05', async () => {
    const started = await service.start(SARA);
    sessions.state.get(started.sessionId)!.userId = '6f1c0000-0000-4000-8000-000000000099';
    expect(await codeOf(started.token)).toBe('ERR-AUTH-05');
  });

  it('an unknown session → ERR-AUTH-05', async () => {
    const started = await service.start(SARA);
    sessions.state.clear();
    expect(await codeOf(started.token)).toBe('ERR-AUTH-05');
  });
});

describe('SessionService.authenticate: the refusal reason (decision table, P3-T5)', () => {
  /** The reason and user of a refusal; the client always gets the same ERR-AUTH-05. */
  async function refusalOf(token: string | undefined): Promise<[string, string | null]> {
    try {
      await service.authenticate(token);
    } catch (error) {
      if (!(error instanceof SessionRefused)) throw error;
      expect(error.code).toBe('ERR-AUTH-05');
      return [error.reason, error.userId];
    }
    throw new Error('the session was accepted');
  }

  it.each([
    ['missing', undefined],
    ['invalid', 'not.a.token'],
  ])('%s token → reason %s, no user', async (reason, token) => {
    expect(await refusalOf(token)).toEqual([reason, null]);
  });

  it.each([
    ['unknown', () => sessions.state.clear()],
    ['revoked', (id: string) => service.end(id)],
    [
      'other_user',
      (id: string) => {
        sessions.state.get(id)!.userId = '6f1c0000-0000-4000-8000-000000000099';
      },
    ],
    [
      'inactive',
      (id: string) => {
        sessions.state.get(id)!.user.status = 'inactive';
      },
    ],
    [
      'role_mismatch',
      (id: string) => {
        sessions.state.get(id)!.user.role = 'admin';
      },
    ],
    ['idle', () => clock.advance(30)],
  ] as const)('%s → that reason, with the token user', async (reason, change) => {
    const started = await service.start(SARA);
    await change(started.sessionId);
    expect(await refusalOf(started.token)).toEqual([reason, SARA.id]);
  });

  it('past the 12 h exp → max_lifetime, with the token user', async () => {
    const started = await service.start(SARA);
    for (let i = 0; i < 25; i++) {
      clock.advance(29);
      await service.authenticate(started.token).catch(() => undefined);
    }
    expect(await refusalOf(started.token)).toEqual(['max_lifetime', SARA.id]);
  });
});
