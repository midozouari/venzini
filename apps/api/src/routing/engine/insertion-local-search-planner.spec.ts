import { describe, expect, it } from 'vitest';
import { Alg05CostCalculator } from '../../cost/engine/cost-calculator';
import { type KitProblem, type KitStation, kitProblem, oneDepot } from '../../testing/routing-kit';
import { InsertionLocalSearchPlanner, type PlannerOptions } from './insertion-local-search-planner';
import { HardRulePlanValidator } from './validator/plan-validator';
import type { SolveOptions } from './route-planner';
import type { RoutingProblem, RoutingResult } from './routing-types';

const validator = new HardRulePlanValidator();

function solve(
  problem: RoutingProblem,
  options: PlannerOptions = {},
  stop: SolveOptions = {},
): RoutingResult {
  const outcome = new InsertionLocalSearchPlanner(new Alg05CostCalculator(), options).solve(
    problem,
    stop,
  );
  if (outcome.kind !== 'plan') throw new Error(`missing ${outcome.missing.join()}`);
  return outcome.result;
}

/** Solves and checks with the validator: 0 violations. */
function plan(k: KitProblem, stop: SolveOptions = {}): RoutingResult {
  const problem = kitProblem(k);
  const result = solve(problem, {}, stop);
  expect(validator.check(problem, result)).toEqual([]);
  return result;
}
/** The construction alone: no budget for the local search. */
const built = (k: KitProblem) => plan(k, { maxEvals: 0 });

const trips = (r: RoutingResult) =>
  r.routes.map((x) => `${x.tankerId}/${x.tripNo}: ${x.stops.map((s) => s.stationId).join(' ')}`);
const st = (
  id: string,
  x: number,
  y: number,
  litres: number,
  extra: Partial<KitStation> = {},
): KitStation => ({
  id,
  x,
  y,
  fuels: [{ fuel: 'P95', litres }],
  ...extra,
});
const singleCompartment = (stations: KitStation[]): KitProblem =>
  oneDepot(stations, { tankers: [{ id: 'T1', home: 'W1', sizes: [10_000] }] });

describe('ALG-04 construction: cheapest insertion in priority order (Eq. 24)', () => {
  it('opens the first station on the lower tanker ID and puts the next one where it adds the fewest km', () => {
    const r = built(
      oneDepot([st('S1', 10, 0, 1000), st('S2', 10, 1, 1000), st('S3', -10, 0, 1000)], {
        tankers: [
          { id: 'T1', home: 'W1', sizes: [10_000] },
          { id: 'T2', home: 'W1', sizes: [10_000] },
        ],
        drivers: { D1: 'W1', D2: 'W1' },
      }),
    );
    // S2, next to S1, adds about 1 km on T1. S3, on the other side, adds 20 km on T1 (10 + 20 − 10) and
    // 20 km on an empty T2 (there and back): the tie goes to the lower tanker ID, T1.
    expect(trips(r)).toEqual(['T1/1: S3 S2 S1']);
  });

  it('takes the stations in priority order, not by distance', () => {
    // S1 (rank 1) is far: it takes the only space; S2 (rank 2), close by, does not fit any more.
    const r = built(
      singleCompartment([st('S1', 30, 0, 8000), st('S2', 1, 0, 8000, { close: 330 })]),
    );
    expect(trips(r)[0]).toBe('T1/1: S1');
  });

  it('lets two stops of the same fuel share one compartment (BR-31: one fuel per compartment)', () => {
    // 2 compartments of 10,000 L. P95 4,000 + 5,000 for S1 and S2, Diesel 9,000 for S3: with one compartment
    // per stop it would need 3; shared, P95 9,000 L fills compartment 1 and Diesel 9,000 L compartment 2.
    const r = built(
      oneDepot(
        [
          st('S1', 5, 0, 4000),
          st('S2', 6, 0, 5000),
          { id: 'S3', x: 7, y: 0, fuels: [{ fuel: 'DIESEL', litres: 9000 }] },
        ],
        { tankers: [{ id: 'T1', home: 'W1', sizes: [10_000, 10_000] }] },
      ),
    );
    expect(r.unserved).toEqual([]);
    expect(r.routes).toHaveLength(1);
    expect(r.routes[0]!.stops.map((s) => s.stationId).sort((a, b) => a.localeCompare(b))).toEqual([
      'S1',
      'S2',
      'S3',
    ]);
    expect(r.routes[0]!.compartments).toEqual([
      { position: 1, sizeL: 10_000, fuelTypeId: 'P95', litres: 9000 },
      { position: 2, sizeL: 10_000, fuelTypeId: 'DIESEL', litres: 9000 },
    ]);
  });

  it('counts each candidate position as one evaluation and never reports a time limit', () => {
    const r = built(oneDepot([st('S1', 10, 0, 1000), st('S2', 20, 0, 1000)]));
    expect(r.stats).toEqual({ evaluations: 3, timeLimited: false }); // 1 position, then 2
  });
});

describe('trip states of a tanker: none → first trip → second trip → full (BR-23)', () => {
  it('opens a second trip only for a station that fits on no first trip, and never a third', () => {
    const r = built(
      singleCompartment([
        st('S1', 5, 0, 8000),
        st('S2', 6, 0, 5000),
        st('S3', 7, 0, 5000),
        st('S4', 8, 0, 5000),
      ]),
    );
    // S3 before or after S2 adds the same 2 km (all on one line): the tie goes to the lower position.
    expect(trips(r)).toEqual(['T1/1: S1', 'T1/2: S3 S2']);
    expect(r.unserved).toEqual([
      {
        stationId: 'S4',
        fuelTypeId: 'P95',
        reason: { code: 'capacity', warehouseId: 'W1', needL: 5000, maxFreeL: 2000 },
      },
    ]);
    const [first, second] = r.routes;
    expect(second!.departureMin).toBeGreaterThanOrEqual(first!.returnMin + 30); // Eq. 22 reload
  });

  it('turns no first trip into a second one: with nothing on the first trip, no second trip opens', () => {
    const r = built(singleCompartment([st('S1', 5, 0, 1000, { close: 302 })]));
    expect(r.routes).toEqual([]);
    expect(r.unserved.map((u) => u.reason.code)).toEqual(['window']);
  });
});

describe('a change to a first trip rechecks the second trip', () => {
  // T1 has one 10,000 L compartment. A (6,000 L) fills the first trip; B (6,000 L) goes on the second trip,
  // whose arrival at B is exactly B's window close. C (1,000 L) fits the first trip by capacity, but the
  // detour delays the first return, the reload and so the second trip: B would be late.
  const A = st('A', 10, 0, 6000);
  const C = st('C', 0, -20, 1000);
  const B = st('B', 0, 10, 6000, { close: 393 });

  it('refuses C on the first trip only because it breaks the second trip, and puts it on the second', () => {
    const r = built(singleCompartment([A, B, C]));
    expect(trips(r)).toEqual(['T1/1: A', 'T1/2: B C']);
    expect(r.routes[1]!.stops[0]).toMatchObject({ stationId: 'B', arrivalMin: 393 });
  });

  it('without the second trip, C goes on the first trip (so the second trip was the only reason)', () => {
    expect(trips(built(singleCompartment([A, C])))).toEqual(['T1/1: C A']);
  });
});

describe('FR-38: the reason of an unserved fuel, the furthest check it passed', () => {
  const codes = (r: RoutingResult) => r.unserved.map((u) => u.reason.code);

  it('no_distance: the station has no distances (ERR-DATA-02)', () => {
    expect(
      codes(plan(oneDepot([st('S1', 5, 0, 1000), st('S2', 6, 0, 1000)], { noDistances: ['S1'] }))),
    ).toEqual(['no_distance']);
  });

  it('no_pair: its warehouse has the stock but no tanker with a driver', () => {
    const r = plan({
      warehouses: [
        { id: 'W1', x: 0, y: 0, stock: { P95: 50_000 } },
        { id: 'W2', x: 20, y: 0, stock: { P95: 50_000 } },
      ],
      stations: [st('S1', 19, 0, 1000), st('S2', 1, 0, 1000)],
      tankers: [{ id: 'T1', home: 'W1', sizes: [10_000] }],
      drivers: { D1: 'W1' },
    });
    expect(r.unserved).toEqual([
      { stationId: 'S1', fuelTypeId: 'P95', reason: { code: 'no_pair', warehouseId: 'W2' } },
    ]);
  });

  it('compartments: the total fits, but no compartment is free for its fuel', () => {
    const r = plan({
      ...singleCompartment([
        st('S1', 5, 0, 1000),
        { id: 'S2', x: 6, y: 0, fuels: [{ fuel: 'DIESEL', litres: 1000 }] },
        { id: 'S3', x: 7, y: 0, fuels: [{ fuel: 'LPG', litres: 1000 }] },
      ]),
      warehouses: [{ id: 'W1', x: 0, y: 0, stock: { P95: 50_000, DIESEL: 50_000, LPG: 50_000 } }],
    });
    expect(trips(r)).toEqual(['T1/1: S1', 'T1/2: S2']);
    expect(codes(r)).toEqual(['compartments']);
  });

  it('window: no position reaches it before its window closes', () => {
    expect(codes(plan(oneDepot([st('S1', 20, 0, 1000, { close: 315 })])))).toEqual(['window']);
  });

  it('depot_close: only a second trip has room, and it would be back after 22:00', () => {
    const r = plan(
      singleCompartment([st('S1', 5, 0, 10_000), st('S2', 500, 0, 1000, { close: 1439 })]),
    );
    expect(codes(r)).toEqual(['depot_close']);
  });
});

describe('ERR-PLAN-01 and FR-37', () => {
  it('returns the missing resources instead of a plan', () => {
    const problem = kitProblem(oneDepot([st('S1', 5, 0, 1000)], { tankers: [] }));
    expect(new InsertionLocalSearchPlanner(new Alg05CostCalculator()).solve(problem)).toEqual({
      kind: 'missing',
      missing: ['tankers'],
    });
  });

  it('gives an empty plan when no station needs fuel', () => {
    const r = plan(oneDepot([]));
    expect(r).toMatchObject({
      routes: [],
      unserved: [],
      totals: { kmHundredths: 0, minutes: 0, litres: 0 },
    });
    expect(r.cost?.storedUsd).toBe(0);
  });

  it('lists available tankers without a driver (FR-35, "no driver")', () => {
    const r = plan(
      oneDepot([st('S1', 5, 0, 1000)], {
        tankers: [
          { id: 'T1', home: 'W1', sizes: [10_000] },
          { id: 'T2', home: 'W1', sizes: [10_000] },
        ],
      }),
    );
    expect(r.unpairedTankers).toEqual(['T2']);
  });
});

describe('ALG-05 in the plan: route and plan costs, ERR-DATA-03', () => {
  it('costs each route from its km with the return leg, and sums stored and shown values (AC-16)', () => {
    const r = plan(oneDepot([st('S1', 48.4, 0, 1000)])); // 96.8 km there and back
    expect(r.routes[0]!.kmHundredths).toBe(9680);
    expect(r.routes[0]!.cost).toMatchObject({ storedUsd: 64.372, shownUsd: 64.37 }); // 96.8 × 0.35 × 1.90
    expect(r.cost).toMatchObject({ storedUsd: 64.372, shownUsd: 64.37 });
    expect(r.costFlag).toBeNull();
  });

  it('flags ERR-DATA-03 and leaves the costs empty without a price', () => {
    const r = plan(oneDepot([st('S1', 5, 0, 1000)], { price: null }));
    expect(r).toMatchObject({ cost: null, costFlag: 'ERR-DATA-03' });
    expect(r.routes[0]!.cost).toBeNull();
  });

  it('flags ERR-DATA-03 when a planned tanker has no consumption, but not for an unused one', () => {
    const missing = plan(
      oneDepot([st('S1', 5, 0, 1000)], {
        tankers: [{ id: 'T1', home: 'W1', sizes: [10_000], consumption: null }],
      }),
    );
    expect(missing).toMatchObject({ cost: null, costFlag: 'ERR-DATA-03' });
    const unused = plan(
      oneDepot([st('S1', 5, 0, 1000)], {
        tankers: [
          { id: 'T1', home: 'W1', sizes: [10_000] },
          { id: 'T2', home: 'W1', sizes: [10_000], consumption: null },
        ],
        drivers: { D1: 'W1', D2: 'W1' },
      }),
    );
    expect(unused.costFlag).toBeNull();
  });
});

describe('determinism (NFR-13): same input, same plan; the input order does not matter', () => {
  // 14 stations around 2 warehouses, 4 tankers, 2 fuels, windows of different widths.
  const stations: KitStation[] = Array.from({ length: 14 }, (_, i) => ({
    id: `S${String(i + 1).padStart(2, '0')}`,
    x: ((i * 37) % 29) - 14,
    y: ((i * 53) % 31) - 15,
    fuels: [
      { fuel: 'P95', litres: 1000 + ((i * 1700) % 7000), hours: 10 + ((i * 13) % 90) },
      ...(i % 3 === 0
        ? [{ fuel: 'DIESEL', litres: 2000 + ((i * 900) % 5000), hours: 5 + ((i * 7) % 60) }]
        : []),
    ],
    open: 300 + ((i * 41) % 240),
    close: 900 + ((i * 59) % 300),
  }));
  const k: KitProblem = {
    warehouses: [
      { id: 'W1', x: -5, y: 0, stock: { P95: 40_000, DIESEL: 20_000 } },
      { id: 'W2', x: 6, y: 3, stock: { P95: 25_000, DIESEL: 6_000 } },
    ],
    stations,
    tankers: [
      { id: 'T1', home: 'W1', sizes: [8000, 8000, 8000] },
      { id: 'T2', home: 'W1', sizes: [10_000, 6000] },
      { id: 'T3', home: 'W2', sizes: [9000, 9000, 9000, 9000] },
      { id: 'T4', home: 'W2', sizes: [12_000, 12_000] },
    ],
    drivers: { D1: 'W1', D2: 'W1', D3: 'W2', D4: 'W2' },
  };
  const problem = kitProblem(k);

  /** The same problem with every list reversed and the matrix points in another order. */
  function shuffled(p: RoutingProblem): RoutingProblem {
    const order = [...p.matrix.points.keys()].sort(
      (a, b) => ((a * 7) % 11) - ((b * 7) % 11) || a - b,
    );
    return {
      ...p,
      stations: [...p.stations].reverse().map((s) => ({ ...s, fuels: [...s.fuels].reverse() })),
      warehouses: [...p.warehouses].reverse().map((w) => ({ ...w, stock: [...w.stock].reverse() })),
      tankers: [...p.tankers]
        .reverse()
        .map((t) => ({ ...t, compartments: [...t.compartments].reverse() })),
      drivers: [...p.drivers].reverse(),
      matrix: {
        points: order.map((i) => p.matrix.points[i]!),
        kmHundredths: order.map((i) => order.map((j) => p.matrix.kmHundredths[i]![j]!)),
        minutes: order.map((i) => order.map((j) => p.matrix.minutes[i]![j]!)),
      },
    };
  }

  it('gives byte-equal JSON for two runs', () => {
    expect(JSON.stringify(solve(problem))).toBe(JSON.stringify(solve(problem)));
  });

  it('gives the same plan from shuffled input', () => {
    const a = solve(problem);
    expect(validator.check(problem, a)).toEqual([]);
    expect(a.routes.length).toBeGreaterThan(2);
    expect(JSON.stringify(solve(shuffled(problem)))).toBe(JSON.stringify(a));
  });
});
