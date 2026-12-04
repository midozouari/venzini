/** One login attempt as LockoutPolicy needs it (TBL-03 login_attempt). */
export interface Attempt {
  at: Date;
  success: boolean;
}

export type LockState = { locked: false } | { locked: true; until: Date; retryAfterMin: number };

const MINUTE_MS = 60_000;

/**
 * LockoutPolicy (SDD 5.3.1, 6.1.2, NFR-21): 5 failed attempts within 15 minutes lock the login for
 * 15 minutes; a successful login resets the count. Pure: it works on the attempts and a time, so every
 * boundary can be tested without a database or a real clock.
 *
 * - Window: a failure counts while it is less than 15 minutes old (at > now − 15 min).
 * - The 5th counted failure locks until its time + 15 minutes; at exactly that time the lock is over.
 * - A success, and the end of a lock, start the count again from zero.
 * - Attempts refused because of a lock are not recorded (they never reach the password check), so
 *   replaying the attempts of the last 30 minutes gives the exact state.
 */
export class LockoutPolicy {
  static readonly MAX_FAILURES = 5;
  static readonly WINDOW_MIN = 15;
  static readonly LOCK_MIN = 15;

  /** How far back the attempts are read: one window plus one lock. */
  historyStart(now: Date): Date {
    return minutesBefore(now, LockoutPolicy.WINDOW_MIN + LockoutPolicy.LOCK_MIN);
  }

  /**
   * The lock state at `now`, from the recent attempts (any order) and an optional stored lock
   * (app_user.locked_until, for example set by the seed).
   */
  check(attempts: readonly Attempt[], now: Date, storedLockedUntil?: Date | null): LockState {
    const replayed = this.lockedUntil(attempts, now);
    const candidates = [replayed, storedLockedUntil].filter(
      (d): d is Date => d instanceof Date && d.getTime() > now.getTime(),
    );
    if (candidates.length === 0) return { locked: false };
    const until = new Date(Math.max(...candidates.map((d) => d.getTime())));
    return {
      locked: true,
      until,
      retryAfterMin: Math.ceil((until.getTime() - now.getTime()) / MINUTE_MS),
    };
  }

  /** Replays the attempts up to `now`: the end of the latest lock they cause, or null. */
  lockedUntil(attempts: readonly Attempt[], now: Date): Date | null {
    const sorted = attempts
      .filter((a) => a.at.getTime() <= now.getTime())
      .sort((a, b) => a.at.getTime() - b.at.getTime());
    let failures: Date[] = [];
    let until: Date | null = null;
    for (const attempt of sorted) {
      if (until && attempt.at.getTime() < until.getTime()) continue;
      if (attempt.success) {
        failures = [];
        continue;
      }
      const windowStart = minutesBefore(attempt.at, LockoutPolicy.WINDOW_MIN).getTime();
      failures = [...failures.filter((f) => f.getTime() > windowStart), attempt.at];
      if (failures.length >= LockoutPolicy.MAX_FAILURES) {
        until = minutesAfter(attempt.at, LockoutPolicy.LOCK_MIN);
        failures = [];
      }
    }
    return until;
  }
}

function minutesBefore(at: Date, minutes: number): Date {
  return new Date(at.getTime() - minutes * MINUTE_MS);
}

function minutesAfter(at: Date, minutes: number): Date {
  return new Date(at.getTime() + minutes * MINUTE_MS);
}
