// P3-T2 AuthService.verifyCredentials (SDD 6.1.2, SEQ-01, FR-01, NFR-21): the six input classes, the
// lockout through the service (including unknown logins), and what is recorded. An in-memory repository
// and a fixed clock; the real PasswordHasher.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { VenziniError } from '../core/errors/venzini-error';
import type { AppConfig } from '../core/config/config.schema';
import { FixedClock } from '../testing/fixed-clock';
import { RecordingSecurityLog } from '../testing/recording-security-log';
import { AuthService } from './auth.service';
import { LoginAlerts } from './login-alerts';
import type { LoginAccount, LoginAttemptRepository } from './login-attempt.repository';
import type { Attempt } from './lockout.policy';
import { PasswordHasher } from './password-hasher';
import type { SessionService } from './session.service';

const PASSWORD = 'correct horse battery';
const START = '2026-11-03T08:00:00Z';

interface Row extends Attempt {
  login: string;
  userId: string | null;
  ip: string | null;
}

/** login_attempt and app_user in memory, with the repository's interface. */
class MemoryRepository {
  readonly rows: Row[] = [];
  readonly accounts = new Map<string, LoginAccount>();

  findAccount(login: string): Promise<LoginAccount | null> {
    return Promise.resolve(this.accounts.get(login.toLowerCase()) ?? null);
  }

  recentAttempts(login: string, since: Date): Promise<Attempt[]> {
    return Promise.resolve(
      this.rows
        .filter((r) => r.login.toLowerCase() === login.toLowerCase() && r.at >= since)
        .map(({ at, success }) => ({ at, success })),
    );
  }

  record(row: Row): Promise<void> {
    this.rows.push(row);
    return Promise.resolve();
  }

  lockAccount(userId: string, until: Date): Promise<void> {
    for (const account of this.accounts.values()) {
      if (account.id === userId) account.lockedUntil = until;
    }
    return Promise.resolve();
  }
}

const hasher = new PasswordHasher();
let passwordHash: string;
let repo: MemoryRepository;
let clock: FixedClock;
let auth: AuthService;
let security: RecordingSecurityLog;

beforeAll(async () => {
  passwordHash = await hasher.hash(PASSWORD);
});

beforeEach(() => {
  repo = new MemoryRepository();
  clock = new FixedClock(START);
  security = new RecordingSecurityLog();
  // The credential check never starts a session; login() and sessions are tested in session.service.spec.ts.
  auth = new AuthService(
    repo as unknown as LoginAttemptRepository,
    hasher,
    clock,
    {} as SessionService,
    { sessionIdleMin: 30 } as AppConfig,
    security,
    new LoginAlerts(clock, security),
  );
  for (const [login, id, status] of [
    ['sara.m', 'u-sara', 'active'],
    ['old.user', 'u-old', 'inactive'],
  ] as const) {
    repo.accounts.set(login, {
      id,
      fullName: `Name of ${login}`,
      role: 'manager',
      status,
      passwordHash,
      lockedUntil: null,
    });
  }
});

/** The error code thrown by verifyCredentials, or 'ok'. */
async function outcome(login: string, password: string): Promise<string> {
  try {
    await auth.verifyCredentials(login, password, '10.0.0.1');
    return 'ok';
  } catch (error) {
    if (error instanceof VenziniError) return error.code;
    throw error;
  }
}

describe('Equivalence partitioning: credentials', () => {
  it('valid login and password: the user ID, name and role, never the hash', async () => {
    const user = await auth.verifyCredentials('sara.m', PASSWORD);
    expect(user).toEqual({ id: 'u-sara', fullName: 'Name of sara.m', role: 'manager' });
    expect(repo.rows).toMatchObject([{ login: 'sara.m', userId: 'u-sara', success: true }]);
  });

  it('login in another case: the same account (logins are unique ignoring case)', async () => {
    expect(await outcome('SARA.M', PASSWORD)).toBe('ok');
  });

  it('wrong password: ERR-AUTH-01, recorded as a failure', async () => {
    expect(await outcome('sara.m', 'wrong password')).toBe('ERR-AUTH-01');
    expect(repo.rows).toMatchObject([{ userId: 'u-sara', success: false, ip: '10.0.0.1' }]);
  });

  it('unknown login: the same ERR-AUTH-01, after a dummy Argon2id verify', async () => {
    const dummy = vi.spyOn(hasher, 'verifyDummy');
    const verify = vi.spyOn(hasher, 'verify');
    expect(await outcome('nobody', PASSWORD)).toBe('ERR-AUTH-01');
    expect(dummy).toHaveBeenCalledOnce();
    expect(verify).toHaveBeenCalledOnce(); // the dummy hash is really verified
    expect(repo.rows).toMatchObject([{ login: 'nobody', userId: null, success: false }]);
    dummy.mockRestore();
    verify.mockRestore();
  });

  it('inactive account with the right password: ERR-AUTH-02', async () => {
    expect(await outcome('old.user', PASSWORD)).toBe('ERR-AUTH-02');
  });

  it('inactive account with a wrong password: ERR-AUTH-01 (the state is not revealed)', async () => {
    expect(await outcome('old.user', 'wrong password')).toBe('ERR-AUTH-01');
  });

  it('unknown login and wrong password give the same error body', async () => {
    const errors = await Promise.all(
      [
        ['nobody', PASSWORD],
        ['sara.m', 'wrong password'],
      ].map(([l, p]) => auth.verifyCredentials(l!, p!).catch((e: unknown) => e as VenziniError)),
    );
    const [unknown, wrong] = errors as VenziniError[];
    expect({ ...unknown, message: unknown!.message }).toEqual({
      ...wrong,
      message: wrong!.message,
    });
  });
});

describe('Boundary Value Analysis: failed attempts through the service (4 / 5 / 6)', () => {
  async function failTimes(login: string, n: number): Promise<string[]> {
    const codes: string[] = [];
    for (let i = 0; i < n; i += 1) {
      codes.push(await outcome(login, 'wrong password'));
      clock.advance(0, 10);
    }
    return codes;
  }

  it('attempts 1 to 5 give ERR-AUTH-01; the 5th stores the lock; the 6th gives ERR-AUTH-03', async () => {
    expect(await failTimes('sara.m', 4)).toEqual(Array(4).fill('ERR-AUTH-01'));
    expect(repo.accounts.get('sara.m')!.lockedUntil).toBeNull();
    expect(await failTimes('sara.m', 1)).toEqual(['ERR-AUTH-01']);
    expect(repo.accounts.get('sara.m')!.lockedUntil).toEqual(new Date('2026-11-03T08:15:40Z'));

    const error = await auth.verifyCredentials('sara.m', PASSWORD).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(VenziniError);
    expect(error).toMatchObject({
      code: 'ERR-AUTH-03',
      params: { n: 15 },
      details: { retry_after_min: 15 },
    });
  });

  it('attempts refused by the lock are not recorded and do not check the password', async () => {
    await failTimes('sara.m', 5);
    const verify = vi.spyOn(hasher, 'verify');
    expect(await outcome('sara.m', PASSWORD)).toBe('ERR-AUTH-03');
    expect(verify).not.toHaveBeenCalled();
    expect(repo.rows).toHaveLength(5);
    verify.mockRestore();
  });

  it('an unknown login locks too, so lockout does not reveal which logins exist', async () => {
    expect(await failTimes('nobody', 5)).toEqual(Array(5).fill('ERR-AUTH-01'));
    expect(await outcome('nobody', 'wrong password')).toBe('ERR-AUTH-03');
  });
});

describe('State transition through the service', () => {
  it('locked → unlocked after 15 minutes → the right password works', async () => {
    for (let i = 0; i < 5; i += 1) await outcome('sara.m', 'wrong password');
    clock.advance(14, 59);
    expect(await outcome('sara.m', PASSWORD)).toBe('ERR-AUTH-03');
    clock.advance(0, 1);
    expect(await outcome('sara.m', PASSWORD)).toBe('ok');
  });

  it('a success resets the count: 4 failures, a success, 4 failures stay unlocked', async () => {
    for (let i = 0; i < 4; i += 1) await outcome('sara.m', 'wrong password');
    expect(await outcome('sara.m', PASSWORD)).toBe('ok');
    for (let i = 0; i < 4; i += 1) {
      expect(await outcome('sara.m', 'wrong password')).toBe('ERR-AUTH-01');
    }
    expect(await outcome('sara.m', PASSWORD)).toBe('ok');
  });

  it('a stored lock (app_user.locked_until) is honoured', async () => {
    repo.accounts.get('sara.m')!.lockedUntil = new Date('2026-11-03T08:12:00Z');
    expect(await auth.verifyCredentials('sara.m', PASSWORD).catch((e: unknown) => e)).toMatchObject(
      { code: 'ERR-AUTH-03', details: { retry_after_min: 12 } },
    );
  });
});

describe('no password or hash in errors', () => {
  it('ERR-AUTH-01, -02 and -03 never carry the password or the hash', async () => {
    const errors: unknown[] = [];
    for (const [login, password] of [
      ['sara.m', 'wrong password'],
      ['old.user', PASSWORD],
      ['nobody', PASSWORD],
    ] as const) {
      errors.push(await auth.verifyCredentials(login, password).catch((e: unknown) => e));
    }
    for (let i = 0; i < 5; i += 1) await outcome('sara.m', 'wrong password');
    errors.push(await auth.verifyCredentials('sara.m', PASSWORD).catch((e: unknown) => e));
    for (const error of errors) {
      const text = JSON.stringify({ ...(error as object), message: (error as Error).message });
      expect(text).not.toContain(PASSWORD);
      expect(text).not.toContain('wrong password');
      expect(text).not.toContain(passwordHash);
    }
  });
});

describe('Security events (OBS-L3, P3-T5): what the credential check writes', () => {
  it('a wrong password: login.failure with the user ID', async () => {
    await outcome('sara.m', 'wrong password');
    expect(security.events).toEqual([
      {
        level: 'info',
        event: 'login.failure',
        fields: { user_id: 'u-sara', reason: 'bad_credentials', ip: '10.0.0.1' },
      },
    ]);
  });

  it('an unknown login: known_login false, never the typed text', async () => {
    await outcome('typed-SECRET', PASSWORD);
    expect(security.events[0]?.fields).toEqual({
      known_login: false,
      reason: 'bad_credentials',
      ip: '10.0.0.1',
    });
    expect(JSON.stringify(security.events)).not.toContain('typed-SECRET');
  });

  it('a deactivated account with the right password: reason inactive', async () => {
    await outcome('old.user', PASSWORD);
    expect(security.events).toMatchObject([
      { event: 'login.failure', fields: { user_id: 'u-old', reason: 'inactive' } },
    ]);
  });

  it('the 5th failure: login.lockout once; the 6th attempt: login.locked_refused', async () => {
    for (let i = 0; i < 5; i++) await outcome('sara.m', 'wrong password');
    expect(security.names.filter((n) => n === 'login.lockout')).toHaveLength(1);
    expect(security.events.at(-1)).toEqual({
      level: 'warn',
      event: 'login.lockout',
      fields: { user_id: 'u-sara', ip: '10.0.0.1', locked_until: '2026-11-03T08:15:00.000Z' },
    });
    await outcome('sara.m', PASSWORD);
    expect(security.events.at(-1)).toEqual({
      level: 'warn',
      event: 'login.locked_refused',
      fields: { user_id: 'u-sara', ip: '10.0.0.1', retry_after_min: 15 },
    });
  });

  it('an unknown login locks too, but writes no login.lockout (no account to name)', async () => {
    for (let i = 0; i < 6; i++) await outcome('nobody', 'x');
    expect(security.names).not.toContain('login.lockout');
    expect(security.events.at(-1)).toMatchObject({
      event: 'login.locked_refused',
      fields: { known_login: false },
    });
  });
});
