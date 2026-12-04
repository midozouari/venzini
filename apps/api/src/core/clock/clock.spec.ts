// The system clock reads the real time (the FixedClock replaces it in tests of time windows).
import { describe, expect, it } from 'vitest';
import { SystemClock } from './clock';

describe('SystemClock', () => {
  it('returns the current time', () => {
    const before = Date.now();
    const now = new SystemClock().now().getTime();
    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(Date.now());
  });
});
