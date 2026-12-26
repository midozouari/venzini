import { describe, expect, it } from 'vitest';
import {
  Alg05CostCalculator,
  type Cost,
  divideHalfEven,
  changePct,
  costFromStored,
} from './cost-calculator';

const calc = new Alg05CostCalculator();
/** A cost from its stored value in thousandths of a dollar, shown half-even with 2 decimals. */
const cost = (milli: number): Cost => {
  const cents = Number(divideHalfEven(BigInt(milli), 10n));
  return { milli, cents, storedUsd: milli / 1000, shownUsd: cents / 100 };
};

describe('ALG-05 route cost (Eq. 26, BR-16, BR-25)', () => {
  it('gives the SDD 5.9.5 example: 96.8 km × 0.36 L/km × $1.90/L = $66.2112 → stored 66.211, shown 66.21', () => {
    expect(calc.routeCost(9680, 0.36, 1.9)).toEqual({
      milli: 66211,
      cents: 6621,
      storedUsd: 66.211,
      shownUsd: 66.21,
    });
  });

  it('rounds half-even to 3 decimals when stored (BVA on the tie)', () => {
    // 1.00 km × 0.125 L/km × $1/L = $0.125 exactly; 0.01 km × 0.125 L/km × $1/L = 1.25 thousandths.
    expect(calc.routeCost(100, 0.125, 1)?.milli).toBe(125);
    expect(calc.routeCost(1, 0.125, 1)?.milli).toBe(1); // 1.25 thousandths → 1 (even)
    expect(calc.routeCost(3, 0.125, 1)?.milli).toBe(4); // 3.75 → 4
    expect(calc.routeCost(1, 0.05, 1)?.milli).toBe(0); // 0.5 thousandths → 0 (even)
    expect(calc.routeCost(3, 0.05, 1)?.milli).toBe(2); // 1.5 → 2 (even)
  });

  it('rounds half-even to 2 decimals when shown: $1.005 → $1.00, $1.015 → $1.02', () => {
    expect(cost(1005).shownUsd).toBe(1);
    expect(cost(1015).shownUsd).toBe(1.02);
    expect(cost(1006).shownUsd).toBe(1.01);
  });

  it('leaves the cost empty when the consumption or the price is missing (ERR-DATA-03)', () => {
    expect(calc.routeCost(9680, null, 1.9)).toBeNull();
    expect(calc.routeCost(9680, 0.36, null)).toBeNull();
  });

  it('is exact for large values (BigInt): 5,000 km × 0.999 L/km × $9.9999/L', () => {
    expect(calc.routeCost(500_000, 0.999, 9.9999)?.milli).toBe(49_949_500); // $49,949.5005 → 49,949.500 (tie → even)
  });
});

describe('ALG-05 plan cost (Eq. 27, FR-42, AC-16)', () => {
  it('stores the sum of the stored route costs and shows the sum of the shown route costs', () => {
    const r = calc.routeCost(1005, 1, 1)!; // 10.05 km × 1 × 1 = $10.050
    const a = cost(1005);
    const b = cost(1005);
    const plan = calc.planCost([a, b])!;
    expect(plan.storedUsd).toBe(2.01); // 1.005 + 1.005 = 2.010 stored
    expect(plan.shownUsd).toBe(2); // shown routes $1.00 + $1.00: never $2.01 (the SDD's half-even claim fails)
    expect(r.storedUsd).toBe(10.05);
  });

  it('is $0 with no route and empty when any route cost is empty', () => {
    expect(calc.planCost([])).toEqual({ milli: 0, cents: 0, storedUsd: 0, shownUsd: 0 });
    expect(calc.planCost([cost(1000), null])).toBeNull();
  });
});

describe('ALG-05 edited against optimal (Eq. 28 and 29, FR-43)', () => {
  it('gives the SDD 5.9.5 example: $412.35 against $388.10 → +$24.25, +6.2%', () => {
    expect(calc.compare(cost(388_100), cost(412_350))).toEqual({
      optimalUsd: 388.1,
      editedUsd: 412.35,
      diffUsd: 24.25,
      diffPct: 6.2,
    });
  });

  it('uses the shown totals, so the panel adds up to the cent', () => {
    const c = calc.compare(cost(1005), cost(2015)); // shown $1.00 and $2.02
    expect(c.editedUsd - c.optimalUsd).toBeCloseTo(c.diffUsd, 10);
    expect(c.diffUsd).toBe(1.02);
  });

  it('rounds the percentage half-even to one decimal (BVA on the tie) and is negative when cheaper', () => {
    expect(calc.compare(cost(20_000), cost(20_010)).diffPct).toBe(0); // 0.05% → 0.0 (even)
    expect(calc.compare(cost(20_000), cost(20_030)).diffPct).toBe(0.2); // 0.15% → 0.2 (even)
    expect(calc.compare(cost(20_000), cost(19_970)).diffPct).toBe(-0.2);
    expect(calc.compare(cost(20_000), cost(20_000)).diffPct).toBe(0);
  });

  it('has no percentage against a $0 optimal plan', () => {
    expect(calc.compare(cost(0), cost(1000)).diffPct).toBeNull();
  });
});

describe('costFromStored', () => {
  it('gives back the cost behind a stored value, whatever its floating-point error', () => {
    for (const milli of [0, 5, 1005, 1015, 121_345, 388_100, 9_999_999])
      expect(costFromStored(milli / 1000)).toEqual(cost(milli));
    expect(costFromStored(0.1 + 0.2)).toEqual(cost(300));
  });
});

describe('changePct (Eq. 29 and 34)', () => {
  it.each([
    [10_000, 10_994, 9.9],
    [10_000, 10_995, 10],
    [10_000, 12_504, 25],
    [10_000, 12_510, 25.1],
    [10_000, 9_000, -10],
    [10_000, 10_000, 0],
    [0, 500, null],
  ])('from %i to %i: %s', (from, to, pct) => {
    expect(changePct(from, to)).toBe(pct);
  });
});

describe('divideHalfEven', () => {
  it('rounds ties to the even neighbour, both signs', () => {
    expect([5n, 15n, 25n, -5n, -15n, 14n, 16n].map((n) => divideHalfEven(n, 10n))).toEqual([
      0n,
      2n,
      2n,
      0n,
      -2n,
      1n,
      2n,
    ]);
  });
});
