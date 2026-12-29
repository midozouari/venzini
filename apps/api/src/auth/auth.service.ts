import { Inject, Injectable } from '@nestjs/common';
import { type LoginResponse, ROLE_HOME } from '@venzini/contracts';
import { Clock } from '../core/clock/clock';
import { APP_CONFIG } from '../core/config/config.module';
import type { AppConfig } from '../core/config/config.schema';
import { VenziniError } from '../core/errors/venzini-error';
import { SecurityLog } from '../core/security/security-log';
import type { UserRole } from '../generated/prisma/enums';
import { type Attempt, LockoutPolicy } from './lockout.policy';
import { LoginAlerts } from './login-alerts';
import { type LoginAccount, LoginAttemptRepository } from './login-attempt.repository';
import { PasswordHasher } from './password-hasher';
import { type ClientInfo, SessionService } from './session.service';

/** The checked account: its ID, name and role only, never the hash. */
export interface VerifiedUser {
  id: string;
  fullName: string;
  role: UserRole;
}

/** A successful login: the API-01 body plus the session token, which goes only into the cookie. */
export interface LoginResult {
  body: LoginResponse;
  token: string;
  maxAgeMs: number;
}

/**
 * AuthService (SDD 5.3.1, 6.1.2, SEQ-01): the credential check (P3-T2) and login (P3-T3), with their
 * security events and alerts (OBS-L3, P3-T5). An account is named in the log by its user ID; the typed
 * login text is never logged (an unknown login is only `known_login: false`).
 */
@Injectable()
export class AuthService {
  private readonly lockout = new LockoutPolicy();

  /** The end of the last check of each login that is being checked. */
  private readonly checking = new Map<string, Promise<void>>();

  constructor(
    private readonly attempts: LoginAttemptRepository,
    private readonly hasher: PasswordHasher,
    private readonly clock: Clock,
    private readonly sessions: SessionService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly security: SecurityLog,
    private readonly alerts: LoginAlerts,
  ) {}

  /**
   * API-01 (SEQ-01, FR-01): checks the credentials, then starts a session. Any refusal throws before a
   * session row exists, so a failed login never leaves a session behind.
   */
  async login(login: string, password: string, client: ClientInfo = {}): Promise<LoginResult> {
    const user = await this.verifyCredentials(login, password, client.ip);
    const session = await this.sessions.start(user, client);
    this.security.write('info', 'login.success', {
      user_id: user.id,
      role: user.role,
      ip: client.ip ?? null,
    });
    return {
      body: {
        user: { id: user.id, full_name: user.fullName, role: user.role },
        home: ROLE_HOME[user.role],
        idle_timeout_min: this.config.sessionIdleMin,
      },
      token: session.token,
      maxAgeMs: session.maxAgeMs,
    };
  }

  /**
   * Checks a login and password (FR-01, NFR-21):
   * 1. A locked login (5 failures in 15 minutes, or a stored lock) gives ERR-AUTH-03 with the minutes
   *    left, without checking the password and without recording the attempt.
   * 2. An unknown login and a wrong password both give ERR-AUTH-01; an unknown login still runs one
   *    Argon2id verify, so the response time does not reveal which logins exist. Unknown logins lock too.
   * 3. A deactivated account gives ERR-AUTH-02, but only after the right password, so the state of an
   *    account is never shown to someone who does not know its password.
   * Every checked attempt is recorded in login_attempt; the 5th failure stores the lock on the account.
   *
   * One check at a time for a login (SEC-P8-02): passwords sent together would all be checked before the first
   * failure is recorded, so more than 5. In memory, like the rate limits: v1 runs one API instance.
   */
  async verifyCredentials(login: string, password: string, ip?: string): Promise<VerifiedUser> {
    const key = login.toLowerCase();
    const before = this.checking.get(key) ?? Promise.resolve();
    const check = before.then(() => this.checkOnce(login, password, ip));
    const ended = check.then(
      () => undefined,
      () => undefined,
    );
    this.checking.set(key, ended);
    try {
      return await check;
    } finally {
      if (this.checking.get(key) === ended) this.checking.delete(key);
    }
  }

  private async checkOnce(login: string, password: string, ip?: string): Promise<VerifiedUser> {
    const now = this.clock.now();
    const account = await this.attempts.findAccount(login);
    const recent = await this.attempts.recentAttempts(login, this.lockout.historyStart(now));
    this.refuseIfLocked(recent, now, account, login, ip);

    const matches = await this.passwordMatches(account, password);
    const attempt = {
      login,
      userId: account?.id ?? null,
      success: matches,
      ip: ip ?? null,
      at: now,
    };
    await this.attempts.record(attempt);
    if (!account || !matches) {
      this.security.write('info', 'login.failure', {
        ...accountFields(account),
        reason: 'bad_credentials',
        ip: ip ?? null,
      });
      this.alerts.recordFailure(ip, login);
      await this.lockIfNeeded(account, [...recent, attempt], now, ip);
      throw new VenziniError('ERR-AUTH-01');
    }
    if (account.status !== 'active') {
      this.security.write('info', 'login.failure', {
        user_id: account.id,
        reason: 'inactive',
        ip: ip ?? null,
      });
      throw new VenziniError('ERR-AUTH-02');
    }
    return { id: account.id, fullName: account.fullName, role: account.role };
  }

  /** ERR-AUTH-03 with the minutes left when the login is locked; it counts as a failed login. */
  private refuseIfLocked(
    recent: Attempt[],
    now: Date,
    account: LoginAccount | null,
    login: string,
    ip: string | undefined,
  ): void {
    const state = this.lockout.check(recent, now, account?.lockedUntil);
    if (!state.locked) return;
    this.security.write('warn', 'login.locked_refused', {
      ...accountFields(account),
      ip: ip ?? null,
      retry_after_min: state.retryAfterMin,
    });
    this.alerts.recordFailure(ip, login);
    throw new VenziniError(
      'ERR-AUTH-03',
      { n: state.retryAfterMin },
      {
        details: {
          retry_after_min: state.retryAfterMin,
        },
      },
    );
  }

  /** Verifies against the stored hash, or against the dummy hash for an unknown login. */
  private passwordMatches(account: LoginAccount | null, password: string): Promise<boolean> {
    return account
      ? this.hasher.verify(account.passwordHash, password)
      : this.hasher.verifyDummy(password);
  }

  /** After a failure: stores the lock on the account when this failure was the 5th in the window. */
  private async lockIfNeeded(
    account: LoginAccount | null,
    attempts: Attempt[],
    now: Date,
    ip: string | undefined,
  ): Promise<void> {
    if (!account) return;
    const until = this.lockout.lockedUntil(attempts, now);
    if (!until || until.getTime() <= now.getTime()) return;
    await this.attempts.lockAccount(account.id, until);
    this.security.write('warn', 'login.lockout', {
      user_id: account.id,
      ip: ip ?? null,
      locked_until: until.toISOString(),
    });
    this.alerts.recordLockout();
  }
}

/** How a login is named in the security log: the account's user ID, never the typed text. */
function accountFields(account: LoginAccount | null): { user_id: string } | { known_login: false } {
  return account ? { user_id: account.id } : { known_login: false };
}
