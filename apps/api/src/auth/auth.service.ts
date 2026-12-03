import { Injectable } from '@nestjs/common';
import { Clock } from '../core/clock/clock';
import { VenziniError } from '../core/errors/venzini-error';
import type { UserRole } from '../generated/prisma/enums';
import { type Attempt, LockoutPolicy } from './lockout.policy';
import { type LoginAccount, LoginAttemptRepository } from './login-attempt.repository';
import { PasswordHasher } from './password-hasher';

/** The checked account: its ID and role only, never the hash. */
export interface VerifiedUser {
  id: string;
  role: UserRole;
}

/**
 * AuthService (SDD 5.3.1, 6.1.2, SEQ-01). P3-T2 builds the credential check behind login(); the session
 * and the endpoint come in P3-T3.
 */
@Injectable()
export class AuthService {
  private readonly lockout = new LockoutPolicy();

  constructor(
    private readonly attempts: LoginAttemptRepository,
    private readonly hasher: PasswordHasher,
    private readonly clock: Clock,
  ) {}

  /**
   * Checks a login and password (FR-01, NFR-21):
   * 1. A locked login (5 failures in 15 minutes, or a stored lock) gives ERR-AUTH-03 with the minutes
   *    left, without checking the password and without recording the attempt.
   * 2. An unknown login and a wrong password both give ERR-AUTH-01; an unknown login still runs one
   *    Argon2id verify, so the response time does not reveal which logins exist. Unknown logins lock too.
   * 3. A deactivated account gives ERR-AUTH-02, but only after the right password, so the state of an
   *    account is never shown to someone who does not know its password.
   * Every checked attempt is recorded in login_attempt; the 5th failure stores the lock on the account.
   */
  async verifyCredentials(login: string, password: string, ip?: string): Promise<VerifiedUser> {
    const now = this.clock.now();
    const account = await this.attempts.findAccount(login);
    const recent = await this.attempts.recentAttempts(login, this.lockout.historyStart(now));
    this.refuseIfLocked(recent, now, account);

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
      await this.lockIfNeeded(account, [...recent, attempt], now);
      throw new VenziniError('ERR-AUTH-01');
    }
    if (account.status !== 'active') throw new VenziniError('ERR-AUTH-02');
    return { id: account.id, role: account.role };
  }

  /** ERR-AUTH-03 with the minutes left when the login is locked. */
  private refuseIfLocked(recent: Attempt[], now: Date, account: LoginAccount | null): void {
    const state = this.lockout.check(recent, now, account?.lockedUntil);
    if (!state.locked) return;
    throw new VenziniError('ERR-AUTH-03', { n: state.retryAfterMin }, undefined, {
      retry_after_min: state.retryAfterMin,
    });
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
  ): Promise<void> {
    if (!account) return;
    const until = this.lockout.lockedUntil(attempts, now);
    if (until && until.getTime() > now.getTime())
      await this.attempts.lockAccount(account.id, until);
  }
}
