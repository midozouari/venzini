import { describe, expect, it } from 'vitest';
import { stockout } from './index';

describe('stockout (ALG-03 Equations 13 and 14)', () => {
  const week = [500, 600, 700, 800, 500, 600, 700];

  it('empties on the day whose demand meets what is left (exactly equal)', () => {
    // 500 + 600 leave 700; day 3 sells exactly 700: L(2) = 700 ≤ ŷ(3) = 700.
    expect(stockout(1800, week)).toEqual({ hours: 72, day: 3 });
  });

  it('1 L more lasts a little into day 4', () => {
    expect(stockout(1801, week)).toEqual({ hours: 72 + 24 / 800, day: 4 });
  });

  it('1 L less empties just before the end of day 3', () => {
    expect(stockout(1799, week)).toEqual({ hours: 48 + (24 * 699) / 700, day: 3 });
  });

  it('skips days with no demand', () => {
    expect(stockout(300, [0, 0, 600, 0, 0, 0, 0])).toEqual({ hours: 48 + 12, day: 3 });
    expect(stockout(300, [0, 0, 0, 0, 0, 0, 0])).toBeNull();
  });

  it('a level of 0 or less is already empty: 0 hours on day 1, also with no demand', () => {
    expect(stockout(0, week)).toEqual({ hours: 0, day: 1 });
    expect(stockout(0, [0, 0, 0, 0, 0, 0, 0])).toEqual({ hours: 0, day: 1 });
    expect(stockout(-5, week)).toEqual({ hours: 0, day: 1 });
  });

  it('null when the tank lasts the 7 days', () => {
    expect(stockout(4401, week)).toBeNull();
    expect(stockout(4400, week)).toEqual({ hours: 168, day: 7 });
    expect(stockout(500, [])).toBeNull();
  });

  it("keeps ST014 Petrol 95's run-out day of 06 Nov 2026 (day 4)", () => {
    const s = stockout(2154, [523, 648, 642, 716, 648, 570, 618]);
    expect(s?.day).toBe(4);
    expect(s?.hours).toBeCloseTo(72 + (24 * 341) / 716, 9);
  });
});
