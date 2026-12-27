import { describe, expect, it } from 'vitest';
import { Alg05CostCalculator } from '../../cost/engine/cost-calculator';
import { type KitProblem, type KitStation, kitProblem } from '../../testing/routing-kit';
import { byUrgency } from './allocation';
import { InsertionLocalSearchPlanner } from './insertion-local-search-planner';
import { HardRulePlanValidator } from './validator/plan-validator';
import type { SolveOptions } from './route-planner';
import type { FuelRequest, RoutingResult } from './routing-types';

function plan(k: KitProblem, stop: SolveOptions = {}): RoutingResult {
  const problem = kitProblem(k);
  const outcome = new InsertionLocalSearchPlanner(new Alg05CostCalculator()).solve(problem, stop);
  if (outcome.kind !== 'plan') throw new Error(`missing ${outcome.missing.join()}`);
  expect(new HardRulePlanValidator().check(problem, outcome.result)).toEqual([]);
  return outcome.result;
}

const delivered = (r: RoutingResult) =>
  r.routes.flatMap((route) =>
    route.stops.flatMap((s) =>
      s.quantities.map((q) => `${s.stationId} ${q.fuelTypeId} ${q.litres} ${route.warehouseId}`),
    ),
  );
const unserved = (r: RoutingResult) =>
  r.unserved.map((u) =>
    `${u.stationId} ${u.fuelTypeId} ${u.reason.code} ${'warehouseId' in u.reason ? (u.reason.warehouseId ?? '') : ''}`.trim(),
  );

// S1 sits next to W1 (1 km) and 9 km from W2. Diesel runs out first (10 h), so it decides; Petrol 95 at 50 h.
const S1: KitStation = {
  id: 'S1',
  x: 1,
  y: 0,
  fuels: [
    { fuel: 'DIESEL', litres: 4000, hours: 10 },
    { fuel: 'P95', litres: 3000, hours: 50 },
  ],
};
// S2 asks for a third fuel that W1 always has, so the preflight never stops the plan.
const S2: KitStation = { id: 'S2', x: 2, y: 0, fuels: [{ fuel: 'LPG', litres: 1000 }] };

function twoDepots(w1: Record<string, number>, w2: Record<string, number>): KitProblem {
  return {
    warehouses: [
      { id: 'W1', x: 0, y: 0, stock: { LPG: 50_000, ...w1 } },
      { id: 'W2', x: 10, y: 0, stock: w2 },
    ],
    stations: [S1, S2],
    tankers: [
      { id: 'T1', home: 'W1', sizes: [10_000, 10_000, 10_000] },
      { id: 'T2', home: 'W2', sizes: [10_000, 10_000, 10_000] },
    ],
    drivers: { D1: 'W1', D2: 'W2' },
  };
}

describe('rule a (decision table): the deciding fuel picks the warehouse, the other fuel follows (BR-24)', () => {
  it('1. deciding fuel at the closest, other fuel there too → both from W1, no fallback', () => {
    const r = plan(twoDepots({ DIESEL: 9000, P95: 9000 }, { DIESEL: 9000, P95: 9000 }));
    expect(delivered(r)).toEqual(expect.arrayContaining(['S1 DIESEL 4000 W1', 'S1 P95 3000 W1']));
    expect(r.fallbacks).toEqual([]);
  });

  it('2. deciding fuel at the closest, other fuel not there → Diesel from W1, Petrol 95 no_stock at W1 (even though W2 has it)', () => {
    const r = plan(twoDepots({ DIESEL: 9000 }, { DIESEL: 9000, P95: 9000 }));
    expect(delivered(r)).toContain('S1 DIESEL 4000 W1');
    expect(unserved(r)).toEqual(['S1 P95 no_stock W1']);
  });

  it('3a. deciding fuel only at the next, other fuel there → both from W2; fallback for Diesel only, since W1 still has Petrol 95', () => {
    const r = plan(twoDepots({ P95: 9000 }, { DIESEL: 9000, P95: 9000 }));
    expect(delivered(r)).toEqual(expect.arrayContaining(['S1 DIESEL 4000 W2', 'S1 P95 3000 W2']));
    expect(r.fallbacks).toEqual([
      { stationId: 'S1', fuelTypeId: 'DIESEL', warehouseId: 'W2', nearestWarehouseId: 'W1' },
    ]);
  });

  it('3b. deciding fuel only at the next, other fuel only there too → both from W2, both listed as fallbacks', () => {
    const r = plan(twoDepots({}, { DIESEL: 9000, P95: 9000 }));
    expect(r.fallbacks.map((f) => f.fuelTypeId)).toEqual(['DIESEL', 'P95']);
  });

  it('4. deciding fuel only at the next, other fuel not there → Diesel from W2, Petrol 95 no_stock at W2', () => {
    const r = plan(twoDepots({ P95: 9000 }, { DIESEL: 9000 }));
    expect(delivered(r)).toContain('S1 DIESEL 4000 W2');
    expect(unserved(r)).toEqual(['S1 P95 no_stock W2']);
  });

  it('5. deciding fuel nowhere, other fuel at the closest → Diesel no_stock, Petrol 95 decides: W1', () => {
    const r = plan(twoDepots({ P95: 9000 }, { P95: 9000 }));
    expect(delivered(r)).toContain('S1 P95 3000 W1');
    expect(unserved(r)).toEqual(['S1 DIESEL no_stock']);
  });

  it('6. deciding fuel nowhere, other fuel nowhere → the station is unserved, both no_stock', () => {
    const r = plan(twoDepots({}, {}));
    expect(unserved(r)).toEqual(['S1 DIESEL no_stock', 'S1 P95 no_stock']);
    expect(r.routes.flatMap((x) => x.stops.map((s) => s.stationId))).toEqual(['S2']);
  });

  it('a warehouse with less than 100 L of the deciding fuel is skipped (BVA: 99 and 100 L)', () => {
    expect(delivered(plan(twoDepots({ DIESEL: 99 }, { DIESEL: 9000 })))).toContain(
      'S1 DIESEL 4000 W2',
    );
    expect(delivered(plan(twoDepots({ DIESEL: 100 }, { DIESEL: 9000 })))).toContain(
      'S1 DIESEL 100 W1',
    );
  });

  it('equal distances go to the lower warehouse ID', () => {
    const k = twoDepots({ DIESEL: 9000, P95: 9000 }, { DIESEL: 9000, P95: 9000 });
    k.warehouses[1] = { ...k.warehouses[1]!, x: 1, y: 1 };
    k.warehouses[0] = { ...k.warehouses[0]!, x: 1, y: -1 };
    expect(delivered(plan(k))).toContain('S1 DIESEL 4000 W1');
  });
});

describe('the deciding fuel (byUrgency)', () => {
  const f = (fuelTypeId: string, hoursToStockout: number | null, requestedL: number) =>
    ({ fuelTypeId, hoursToStockout, requestedL }) as FuelRequest;

  it('fewest hours first, null last; ties: larger request, then fuel ID', () => {
    const fuels = [
      f('A', null, 9000),
      f('B', 30, 1000),
      f('C', 10, 1000),
      f('D', 30, 2000),
      f('E', 30, 2000),
    ];
    expect(fuels.sort(byUrgency).map((x) => x.fuelTypeId)).toEqual(['C', 'D', 'E', 'B', 'A']);
    expect(
      [f('A', null, 1000), f('B', null, 2000)].sort(byUrgency).map((x) => x.fuelTypeId),
    ).toEqual(['B', 'A']);
  });
});

const oneFuel = (
  id: string,
  x: number,
  litres: number,
  extra: Partial<KitStation> = {},
): KitStation => ({
  id,
  x,
  y: 0,
  fuels: [{ fuel: 'P95', litres }],
  ...extra,
});

function depot(stock: number, stations: KitStation[]): KitProblem {
  return {
    warehouses: [{ id: 'W1', x: 0, y: 0, stock: { P95: stock } }],
    stations,
    tankers: [
      { id: 'T1', home: 'W1', sizes: [10_000, 10_000] },
      { id: 'T2', home: 'W1', sizes: [10_000, 10_000] },
    ],
    drivers: { D1: 'W1', D2: 'W1' },
  };
}

describe('Eq. 19: what is asked or what is left, in whole 100 L, in priority order (FR-26, BR-08)', () => {
  it('gives the full request when the stock equals it', () => {
    expect(delivered(plan(depot(5000, [oneFuel('S1', 5, 5000)])))).toEqual(['S1 P95 5000 W1']);
  });

  it('rounds what is left down to 100 L (stock 4,999 → 4,900)', () => {
    expect(delivered(plan(depot(4999, [oneFuel('S1', 5, 5000)])))).toEqual(['S1 P95 4900 W1']);
  });

  it('serves the higher priority first; the next one is partly served, the last unserved', () => {
    const r = plan(
      depot(8000, [oneFuel('S1', 5, 5000), oneFuel('S2', 6, 5000), oneFuel('S3', 7, 5000)]),
    );
    expect(delivered(r).toSorted((a, b) => a.localeCompare(b))).toEqual([
      'S1 P95 5000 W1',
      'S2 P95 3000 W1',
    ]);
    expect(unserved(r)).toEqual(['S3 P95 no_stock']);
  });
});

describe('point b: stock given to a station that fits on no trip goes back', () => {
  // S1 (rank 1) cannot be reached before its window closes; its 5,000 L go to S2.
  const k = depot(5000, [oneFuel('S1', 50, 5000, { close: 5 * 60 + 10 }), oneFuel('S2', 5, 5000)]);

  it('the next station gets it', () => {
    const r = plan(k, { maxEvals: 0 }); // the construction alone
    expect(unserved(r)).toEqual(['S1 P95 window W1']);
    expect(delivered(r)).toEqual(['S2 P95 5000 W1']);
  });

  it('S1 is tried again at the end and gets the reason of that last try: S2 took the stock', () => {
    const r = plan(k);
    expect(unserved(r)).toEqual(['S1 P95 no_stock']);
    expect(delivered(r)).toEqual(['S2 P95 5000 W1']);
  });
});

describe('point c: the size cap of one tanker, deciding fuel first', () => {
  it('gives Diesel all three compartments and leaves Petrol 95 unserved for capacity', () => {
    const r = plan({
      warehouses: [{ id: 'W1', x: 0, y: 0, stock: { DIESEL: 90_000, P95: 90_000 } }],
      stations: [
        {
          id: 'S1',
          x: 5,
          y: 0,
          fuels: [
            { fuel: 'DIESEL', litres: 25_000, hours: 5 },
            { fuel: 'P95', litres: 15_000, hours: 40 },
          ],
        },
      ],
      tankers: [{ id: 'T1', home: 'W1', sizes: [10_000, 10_000, 10_000] }],
      drivers: { D1: 'W1' },
    });
    expect(delivered(r)).toEqual(['S1 DIESEL 25000 W1']);
    expect(r.unserved).toEqual([
      {
        stationId: 'S1',
        fuelTypeId: 'P95',
        reason: { code: 'capacity', warehouseId: 'W1', needL: 15_000, maxFreeL: 0 },
      },
    ]);
  });

  it('caps a request larger than any tanker to the biggest one', () => {
    const r = plan({
      ...depot(90_000, [oneFuel('S1', 5, 35_000)]),
      tankers: [
        { id: 'T1', home: 'W1', sizes: [10_000, 10_000] },
        { id: 'T2', home: 'W1', sizes: [12_000, 12_000, 6_000] },
      ],
    });
    expect(delivered(r)).toEqual(['S1 P95 30000 W1']);
  });
});
