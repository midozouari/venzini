// P3-T2 LockoutPolicy (SDD 5.3.1, 6.1.2, NFR-21): 5 failures within 15 minutes lock for 15 minutes; a
// success resets the count. Pure, so every boundary is tested at the second.
import { describe, expect, it } from 'vitest';
import { type Attempt, LockoutPolicy } from './lockout.policy';

const policy = new LockoutPolicy();
const T0 = new Date('2026-11-03T08:00:00Z');

/** T0 plus minutes and seconds. */
const at = (minutes: number, seconds = 0): Date =>
  new Date(T0.getTime() + (minutes * 60 + seconds) * 1000);
const fail = (minutes: number, seconds = 0): Attempt => ({
  at: at(minutes, seconds),
  success: false,
});
const ok = (minutes: number, seconds = 0): Attempt => ({ at: at(minutes, seconds), success: true });
/** n failures one second apart, starting at T0. */
const failures = (n: number): Attempt[] => Array.from({ length: n }, (_, i) => fail(0, i));

describe('TC-SEC-03 Boundary Value Analysis: failed attempts (lock at 5)', () => {
  it('4 failures: not locked', () => {
    expect(policy.check(failures(4), at(1))).toEqual({ locked: false });
  });

  it('5 failures: locked for 15 minutes from the 5th', () => {
    expect(policy.check(failures(5), at(0, 4))).toEqual({
      locked: true,
      until: at(15, 4),
      retryAfterMin: 15,
    });
  });

  it('6 failures: still one lock, from the 5th (a 6th is refused before it is recorded)', () => {
    // Recorded 6th attempts only exist after a lock ends; one inside the lock must not extend it.
    expect(policy.check([...failures(5), fail(1)], at(1))).toEqual({
      locked: true,
      until: at(15, 4),
      retryAfterMin: 15,
    });
  });
});

describe('TC-SEC-03 Boundary Value Analysis: the 15-minute window', () => {
  it('5th failure 14:59 after the 1st: inside the window, locked', () => {
    const attempts = [fail(0), fail(1), fail(2), fail(3), fail(14, 59)];
    expect(policy.check(attempts, at(14, 59)).locked).toBe(true);
  });

  it('5th failure 15:00 after the 1st: the 1st has left the window, not locked', () => {
    const attempts = [fail(0), fail(1), fail(2), fail(3), fail(15)];
    expect(policy.check(attempts, at(15))).toEqual({ locked: false });
  });
});

describe('TC-SEC-03 Boundary Value Analysis: the end of the 15-minute lock', () => {
  const locked = failures(5); // lock from T0+0:04 until T0+15:04

  it('14:59 after the lock started: still locked, 1 minute left (rounded up)', () => {
    expect(policy.check(locked, at(15, 3))).toEqual({
      locked: true,
      until: at(15, 4),
      retryAfterMin: 1,
    });
  });

  it('15:00 after the lock started: unlocked', () => {
    expect(policy.check(locked, at(15, 4))).toEqual({ locked: false });
  });

  it('retry_after_min rounds up: 14 min 1 s left gives 15', () => {
    expect(policy.check(locked, at(1, 3))).toMatchObject({ retryAfterMin: 15 });
  });
});

describe('TC-SEC-03 State transition: unlocked → locked → unlocked', () => {
  it('locks on the 5th failure, unlocks after 15 minutes with the count back at zero', () => {
    const history = failures(5);
    expect(policy.check(history.slice(0, 4), at(0, 3)).locked).toBe(false); // unlocked
    expect(policy.check(history, at(0, 4)).locked).toBe(true); // → locked
    expect(policy.check(history, at(15, 4)).locked).toBe(false); // → unlocked after 15 minutes
    // After the lock the count starts again: 4 new failures do not lock, the 5th does.
    const after = [...history, fail(16), fail(17), fail(18), fail(19)];
    expect(policy.check(after, at(19)).locked).toBe(false);
    expect(policy.check([...after, fail(20)], at(20)).locked).toBe(true);
  });

  it('a success resets the count: 4 failures, a success, 4 failures stay unlocked', () => {
    const attempts = [...failures(4), ok(1), fail(2), fail(3), fail(4), fail(5)];
    expect(policy.check(attempts, at(5))).toEqual({ locked: false });
    expect(policy.check([...attempts, fail(6)], at(6)).locked).toBe(true);
  });
});

describe('stored lock (app_user.locked_until)', () => {
  it('a stored lock in the future locks even without failures', () => {
    expect(policy.check([], at(0), at(12))).toEqual({
      locked: true,
      until: at(12),
      retryAfterMin: 12,
    });
  });

  it('a stored lock in the past is ignored', () => {
    expect(policy.check([], at(12), at(12))).toEqual({ locked: false });
  });

  it('the later of the stored and the replayed lock wins', () => {
    expect(policy.check(failures(5), at(1), at(5))).toMatchObject({ until: at(15, 4) });
    expect(policy.check(failures(5), at(1), at(20))).toMatchObject({ until: at(20) });
  });
});

describe('historyStart', () => {
  it('reads one window plus one lock back (30 minutes)', () => {
    expect(policy.historyStart(at(30))).toEqual(T0);
  });

  it('ignores attempts after now and accepts any order', () => {
    expect(policy.check([...failures(4), fail(10)].reverse(), at(5))).toEqual({ locked: false });
  });
});
