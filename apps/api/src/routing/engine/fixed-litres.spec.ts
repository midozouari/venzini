// P7 Build 3: litres fixed by the manager (FR-58, FR-59; docs/phase-7-plan.md, point c), on hand-made problems:
// delivered exactly or not at all, and the validator that proves it. The seeded scenarios are in test/ai/fixed-litres.spec.ts.
import { describe, expect, it } from 'vitest';
import { Alg05CostCalculator } from '../../cost/engine/cost-calculator';
import { type KitProblem, type KitStation, kitProblem, oneDepot } from '../../testing/routing-kit';
import { InsertionLocalSearchPlanner } from './insertion-local-search-planner';
import type { RoutingProblem, RoutingResult } from './routing-types';
import { HardRulePlanValidator } from './validator/plan-validator';

const planner = new InsertionLocalSearchPlanner(new Alg05CostCalculator());
const validator = new HardRulePlanValidator();

const ranked = (k: KitProblem): RoutingProblem => {
  const p = kitProblem(k);
  return { ...p, stations: p.stations.map((s, i) => ({ ...s, rank: i + 1 })) };
};
function solve(k: KitProblem): { problem: RoutingProblem; result: RoutingResult } {
  const problem = ranked(k);
  const outcome = planner.solve(problem);
  if (outcome.kind !== 'plan') throw new Error('expected a plan');
  return { problem, result: outcome.result };
}
/** A plan that delivers every fixed fuel and breaks no rule. */
function valid(k: KitProblem): RoutingResult {
  const { problem, result } = solve(k);
  expect(validator.check(problem, result)).toEqual([]);
  return result;
}
const litresAt = (r: RoutingResult, id: string) =>
  Object.fromEntries(
    r.routes
      .flatMap((x) => x.stops)
      .filter((s) => s.stationId === id)
      .flatMap((s) => s.quantities.map((q) => [q.fuelTypeId, q.litres])),
  );
const at = (id: string, x: number, ...fuels: KitStation['fuels']): KitStation => ({
  id,
  x,
  y: 0,
  fuels,
});

describe('a fixed fuel gets exactly its litres', () => {
  it.each([1, 50, 6_999, 7_001, 10_000, 14_000])(
    '%i L, whatever its request of 10,000 L',
    (fixed) => {
      const result = valid(oneDepot([at('A', 5, { fuel: 'P95', litres: 10_000, fixed })]));
      expect(litresAt(result, 'A')).toEqual({ P95: fixed });
      expect(result.totals.litres).toBe(fixed);
    },
  );

  it('a tank that needs nothing can still get litres', () => {
    const result = valid(oneDepot([at('A', 5, { fuel: 'P95', litres: 0, fixed: 700 })]));
    expect(litresAt(result, 'A')).toEqual({ P95: 700 });
  });

  it('the other fuel of the station takes the room left, in whole 100 L', () => {
    const result = valid(
      oneDepot(
        [
          at(
            'A',
            5,
            { fuel: 'DIESEL', litres: 9_000, hours: 5 },
            { fuel: 'P95', litres: 3_000, fixed: 5_001 },
          ),
        ],
        { tankers: [{ id: 'T1', home: 'W1', sizes: [6_000, 4_050] }] },
      ),
    );
    expect(litresAt(result, 'A')).toEqual({ P95: 5_001, DIESEL: 4_000 });
  });

  it('a station of lower rank with fixed litres is placed first at the second try', () => {
    // One tanker of 10,000 L that can make no second trip in time: only one of the two fits.
    const problem = oneDepot(
      [
        { ...at('A', 5, { fuel: 'P95', litres: 8_000, hours: 1 }), close: 360 },
        { ...at('B', 5, { fuel: 'P95', litres: 8_000, fixed: 8_000 }), close: 360 },
      ],
      { tankers: [{ id: 'T1', home: 'W1', sizes: [10_000] }] },
    );
    const result = valid(problem);
    expect(litresAt(result, 'B')).toEqual({ P95: 8_000 });
    expect(litresAt(result, 'A')).toEqual({});
    expect(result.unserved.map((u) => u.stationId)).toEqual(['A']);
  });
});

describe('the warehouse must have all of it left (BR-17)', () => {
  const two = (near: Record<string, number>, far: Record<string, number>): Partial<KitProblem> => ({
    warehouses: [
      { id: 'W1', x: 0, y: 0, stock: near },
      { id: 'W2', x: 60, y: 0, stock: far },
    ],
    tankers: [
      { id: 'T1', home: 'W1', sizes: [10_000, 10_000] },
      { id: 'T2', home: 'W2', sizes: [10_000, 10_000] },
    ],
    drivers: { D1: 'W1', D2: 'W2' },
  });

  it('a nearer warehouse with a part of it is passed over; no "has none left" is claimed', () => {
    const result = valid(
      oneDepot(
        [at('A', 5, { fuel: 'P95', litres: 6_000, fixed: 5_000 })],
        two({ P95: 4_999 }, { P95: 9_000 }),
      ),
    );
    expect(result.routes.map((r) => r.warehouseId)).toEqual(['W2']);
    expect(result.fallbacks).toEqual([]);
  });

  it('exactly enough is enough', () => {
    const result = valid(
      oneDepot(
        [at('A', 5, { fuel: 'P95', litres: 6_000, fixed: 5_000 })],
        two({ P95: 5_000 }, { P95: 9_000 }),
      ),
    );
    expect(result.routes.map((r) => r.warehouseId)).toEqual(['W1']);
  });

  it('a more urgent fuel that only the other warehouse has: its reason names this one', () => {
    const result = valid(
      oneDepot(
        [
          at(
            'A',
            5,
            { fuel: 'DIESEL', litres: 1_000, hours: 2 },
            { fuel: 'P95', litres: 1_000, fixed: 900 },
          ),
        ],
        two({ DIESEL: 5_000 }, { P95: 5_000 }),
      ),
    );
    expect(result.routes.map((r) => r.warehouseId)).toEqual(['W2']);
    expect(result.unserved).toEqual([
      { stationId: 'A', fuelTypeId: 'DIESEL', reason: { code: 'no_stock', warehouseId: 'W2' } },
    ]);
  });
});

describe('what cannot be delivered is left out whole, with the reason', () => {
  const reasons = (k: KitProblem) => {
    const { problem, result } = solve(k);
    // Such a plan is never stored: the service refuses it, and the validator would too.
    expect(validator.check(problem, result).map((v) => v.rule)).toContain('FIXED');
    return result.unserved.map((u) => [u.stationId, u.fuelTypeId, u.reason.code]);
  };

  it('more than any warehouse has left', () => {
    expect(
      reasons(
        oneDepot([at('A', 5, { fuel: 'P95', litres: 5_000, fixed: 5_001 })], {
          warehouses: [{ id: 'W1', x: 0, y: 0, stock: { P95: 5_000 } }],
        }),
      ),
    ).toEqual([['A', 'P95', 'short_stock']]);
  });

  it('more than the largest tanker, and a split its compartments cannot hold', () => {
    const tankers = [{ id: 'T1', home: 'W1', sizes: [6_000, 4_000] }];
    expect(
      reasons(oneDepot([at('A', 5, { fuel: 'P95', litres: 9_000, fixed: 10_001 })], { tankers })),
    ).toEqual([['A', 'P95', 'capacity']]);
    expect(
      reasons(
        oneDepot(
          [
            at(
              'A',
              5,
              { fuel: 'DIESEL', litres: 5_000, fixed: 5_000 },
              { fuel: 'P95', litres: 5_000, fixed: 5_000 },
            ),
          ],
          { tankers },
        ),
      ),
    ).toContainEqual(['A', 'P95', 'compartments']);
  });

  it('an unloading time that breaks the depot closing time or a window', () => {
    // 60 km each way: the station is reached at 06:00, exactly when it closes.
    const late = at('A', 61, { fuel: 'P95', litres: 5_000, fixed: 5_000 });
    expect(reasons(oneDepot([{ ...late, close: 360 }]))).toEqual([['A', 'P95', 'window']]);
  });
});

describe('0 litres (FR-58)', () => {
  it('one fuel: not delivered, but its row stays at the stop', () => {
    const result = valid(
      oneDepot([
        at('A', 5, { fuel: 'DIESEL', litres: 4_000 }, { fuel: 'P95', litres: 3_000, fixed: 0 }),
      ]),
    );
    expect(litresAt(result, 'A')).toEqual({ DIESEL: 4_000, P95: 0 });
    expect(result.unserved).toEqual([]);
    expect(result.routes[0]!.compartments.some((c) => c.fuelTypeId === 'P95')).toBe(false);
  });

  it('every fuel: the station leaves the plan with its true reason', () => {
    const result = valid(
      oneDepot([
        at(
          'A',
          5,
          { fuel: 'DIESEL', litres: 4_000, fixed: 0 },
          { fuel: 'P95', litres: 3_000, fixed: 0 },
        ),
        at('B', 7, { fuel: 'P95', litres: 1_000 }),
      ]),
    );
    expect(litresAt(result, 'A')).toEqual({});
    expect(result.unserved).toEqual(
      ['DIESEL', 'P95'].map((fuelTypeId) => ({
        stationId: 'A',
        fuelTypeId,
        reason: { code: 'set_to_zero' },
      })),
    );
  });

  it('a fuel at 0 beside one that no tanker can bring: each has its own reason', () => {
    const station = at(
      'A',
      5,
      { fuel: 'DIESEL', litres: 1_000 },
      { fuel: 'P95', litres: 1, fixed: 0 },
    );
    const reasonsOf = (k: KitProblem) => valid(k).unserved.map((u) => u.reason.code);
    expect(
      reasonsOf(
        oneDepot([station, at('B', 1, { fuel: 'P95', litres: 100 })], { noDistances: ['A'] }),
      ),
    ).toEqual(['no_distance', 'set_to_zero']);
    expect(reasonsOf(oneDepot([{ ...station, x: 300, close: 360 }]))).toEqual([
      'window',
      'set_to_zero',
    ]);
  });
});

describe('the validator refuses every other quantity', () => {
  const k = oneDepot([
    at('A', 5, { fuel: 'DIESEL', litres: 4_000 }, { fuel: 'P95', litres: 3_000, fixed: 2_500 }),
  ]);
  const withLitres = (change: number): string[] => {
    const { problem, result } = solve(k);
    const changed = {
      ...result,
      routes: result.routes.map((r) => ({
        ...r,
        stops: r.stops.map((s) => ({
          ...s,
          quantities: s.quantities.map((q) =>
            q.fuelTypeId === 'P95' ? { ...q, litres: q.litres + change } : q,
          ),
        })),
      })),
    };
    return validator.check(problem, changed).map((v) => v.rule);
  };

  it.each([1, -1, 100, -100, 500, -2_500])('%i L away from the fixed litres', (change) => {
    expect(withLitres(change)).toContain('FIXED');
  });

  it('a fuel said to be set to 0 that the manager did not touch', () => {
    const { problem, result } = solve(oneDepot([at('A', 5, { fuel: 'P95', litres: 1_000 })]));
    const reason = { code: 'set_to_zero' } as const;
    const changed = {
      ...result,
      routes: [],
      unserved: [{ stationId: 'A', fuelTypeId: 'P95', reason }],
    };
    expect(validator.check(problem, changed).map((v) => v.rule)).toContain('FIXED');
  });

  it('a tank that cannot take the fixed litres (BR-04)', () => {
    const problem = ranked(oneDepot([at('A', 5, { fuel: 'P95', litres: 1_000, fixed: 11_001 })]));
    const outcome = planner.solve(problem);
    if (outcome.kind !== 'plan') throw new Error('expected a plan');
    expect(validator.check(problem, outcome.result).map((v) => v.rule)).toEqual(['BR-04']);
  });
});

describe('a rejected station leaves a gap in the ranks', () => {
  it('leaving out the last station still counts in Equation 23, so it is served', () => {
    const problem = ranked(
      oneDepot([1, 2, 3, 4].map((i) => at(`S${i}`, i * 3, { fuel: 'P95', litres: 1_000 }))),
    );
    const left = { ...problem, stations: problem.stations.filter((s) => s.rank > 2) };
    const outcome = planner.solve(left);
    if (outcome.kind !== 'plan') throw new Error('expected a plan');
    expect(outcome.result.unserved).toEqual([]);
    expect(validator.check(left, outcome.result)).toEqual([]);
  });
});
