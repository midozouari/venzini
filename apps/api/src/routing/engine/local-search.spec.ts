import { describe, expect, it } from 'vitest';
import { Alg05CostCalculator } from '../../cost/engine/cost-calculator';
import { type KitTrips, planState, tripsOf } from '../../testing/plan-kit';
import { type KitProblem, type KitStation, kitProblem, oneDepot } from '../../testing/routing-kit';
import { InsertionLocalSearchPlanner } from './insertion-local-search-planner';
import { IDLE_EVALS, improve, tryMove } from './local-search';
import { type Move, type MoveKind, movesOf } from './moves';
import type { PlanState } from './placement';
import { HardRulePlanValidator } from './validator/plan-validator';
import type { SolveOptions } from './route-planner';
import type { RoutingProblem, RoutingResult } from './routing-types';

const st = (
  id: string,
  x: number,
  y: number,
  litres = 1000,
  extra: Partial<KitStation> = {},
): KitStation => ({ id, x, y, fuels: [{ fuel: 'P95', litres }], ...extra });
const fuel = (id: string, x: number, f: string): KitStation => ({
  id,
  x,
  y: 0,
  fuels: [{ fuel: f, litres: 1000 }],
});
/** W1 with two tankers of one 10,000 L compartment. */
const two = (stations: KitStation[], consumption = [0.35, 0.35], size = 10_000): KitProblem =>
  oneDepot(stations, {
    tankers: consumption.map((c, i) => ({
      id: `T${i + 1}`,
      home: 'W1',
      sizes: [size],
      consumption: c,
    })),
    drivers: { D1: 'W1', D2: 'W1' },
  });

const tanker = (plan: PlanState, id: string) =>
  plan.construction.tankers.find((t) => t.pair.tanker.tankerId === id)!;
const km = ({ construction, ctx }: PlanState) =>
  construction.tankers
    .flatMap((t) => t.trips.map((x) => ['W1', ...x.map((s) => s.stationId), 'W1']))
    .flatMap((p) => p.slice(1).map((to, i) => ctx.net.km(p[i]!, to)))
    .reduce((a, b) => a + b, 0);

/** Moves station `index` of a trip to a position of another trip. */
const relocate = (
  plan: PlanState,
  [from, trip, index]: [string, 0 | 1, number],
  [to, targetTrip, position]: [string, 0 | 1, number],
): Move => ({
  kind: 'relocate',
  tanker: tanker(plan, from),
  trip,
  index,
  target: tanker(plan, to),
  targetTrip,
  position,
});
const whole = (plan: PlanState, a: [string, 0 | 1], b: [string, 0 | 1]): Move => ({
  kind: 'whole_trip',
  tanker: tanker(plan, a[0]),
  trip: a[1],
  target: tanker(plan, b[0]),
  targetTrip: b[1],
});

/** Two stations of two trips change places. */
const exchange = (
  plan: PlanState,
  [a, trip, index]: [string, 0 | 1, number],
  [b, targetTrip, targetIndex]: [string, 0 | 1, number],
): Move => ({
  kind: 'exchange',
  tanker: tanker(plan, a),
  trip,
  index,
  target: tanker(plan, b),
  targetTrip,
  targetIndex,
});

/** The move is refused and changes nothing; `relaxed`, the same plan without the rule, allows it. */
function refused(
  k: KitProblem,
  relaxed: KitProblem,
  trips: KitTrips,
  move: (p: PlanState) => Move,
  matrix: (p: RoutingProblem) => void = () => undefined,
) {
  const make = (kit: KitProblem) => {
    const problem = kitProblem(kit);
    matrix(problem);
    return planState(problem, trips);
  };
  const plan = make(k);
  const before = plan.construction.tankers.map((t) => t.trips);
  // `shake` asks only whether the move is feasible, so the cost cannot be what refuses it.
  expect(tryMove(plan, move(plan), true)).toBe(false);
  plan.construction.tankers.forEach((t, i) => expect(t.trips).toBe(before[i]));
  const free = make(relaxed);
  expect(tryMove(free, move(free), true)).toBe(true);
}

describe('2-opt: Equation 23 decides, not the distance', () => {
  // B runs dry at 05:20: only a direct drive (20 km, 20 minutes) is in time.
  const k = oneDepot([
    { ...st('B', 20, 0), fuels: [{ fuel: 'P95', litres: 1000, hours: 320 / 60 }] },
    st('A', 10, 0),
    st('C', 20, 10),
  ]);
  const reverse = (plan: PlanState): Move => ({
    kind: 'two_opt',
    tanker: tanker(plan, 'T1'),
    trip: 0,
    from: 0,
    to: 1,
  });

  it('keeps a move that removes a stockout although it adds km', () => {
    const plan = planState(kitProblem(k), { T1: [['A', 'B', 'C'], []] });
    const before = km(plan);
    expect(tryMove(plan, reverse(plan))).toBe(true);
    expect(tripsOf(plan)).toEqual(['T1: B A C | ']);
    expect(km(plan)).toBeGreaterThan(before);
  });

  it('refuses a shorter route that creates a stockout, and leaves the plan as it was', () => {
    const plan = planState(kitProblem(k), { T1: [['B', 'A', 'C'], []] });
    const trips = tanker(plan, 'T1').trips;
    expect(tryMove(plan, reverse(plan))).toBe(false);
    expect(tanker(plan, 'T1').trips).toBe(trips);
    expect(plan.construction.evaluations).toBe(1);
  });
});

describe('relocate: every rule of the construction holds', () => {
  const toT2 = (p: PlanState) => relocate(p, ['T1', 0, 0], ['T2', 0, 0]);

  it('refused by the capacity of the target', () => {
    const trips: KitTrips = { T1: [['A'], []], T2: [['B'], []] };
    const k = (litres: number) => two([st('A', 5, 0, 6000), st('B', 6, 0, litres)]);
    refused(k(4100), k(4000), trips, toT2);
  });

  it('refused by the compartments of the target, although the litres fit', () => {
    const trips: KitTrips = { T1: [['A'], []], T2: [['B'], []] };
    refused(
      two([fuel('A', 5, 'P95'), fuel('B', 6, 'DIESEL')]),
      two([fuel('A', 5, 'P95'), fuel('B', 6, 'P95')]),
      trips,
      toT2,
    );
  });

  it('refused by a window on the target trip', () => {
    // A first (10 km, 18 minutes there, 10 km back past W1), then B at 05:48 instead of 05:10.
    const trips: KitTrips = { T1: [['A'], []], T2: [['B'], []] };
    const k = (close: number) => two([st('A', -10, 0), st('B', 10, 0, 1000, { close })]);
    refused(k(347), k(348), trips, toT2);
  });

  it('refused by the second trip of the target tanker, which would leave too late', () => {
    const trips: KitTrips = { T1: [['A'], []], T2: [['B'], ['C']] };
    // T2 with A and B: 5 + 18 + 1 + 18 + 6 = back at 05:48, reload, C (10 km) at 06:28.
    const k = (close: number) =>
      two([st('A', 5, 0), st('B', 6, 0), st('C', 0, 10, 1000, { close })]);
    refused(k(387), k(388), trips, toT2);
  });

  it('refused by the second trip of the source tanker, when the shorter first trip takes longer', () => {
    // Without A, T1 drives from W1 to B in 100 minutes: back at 05:00 + 100 + 18 + 6, reload, C at 07:44.
    const trips: KitTrips = { T1: [['A', 'B'], ['C']], T2: [[], []] };
    const k = (close: number) =>
      two([st('A', 5, 0), st('B', 6, 0), st('C', 0, 10, 1000, { close })]);
    refused(k(463), k(464), trips, toT2, (p) => {
      const { points, minutes } = p.matrix;
      (minutes[points.indexOf('W1')] as number[])[points.indexOf('B')] = 100;
    });
  });
});

describe('relocate and empty trips', () => {
  it('empties a first trip: the second becomes the first and leaves from 05:00', () => {
    const plan = planState(kitProblem(two([st('A', 5, 0), st('B', 6, 0)])), {
      T1: [['A'], ['B']],
      T2: [[], []],
    });
    expect(tryMove(plan, relocate(plan, ['T1', 0, 0], ['T2', 0, 0]), true)).toBe(true);
    expect(tripsOf(plan)).toEqual(['T1: B | ', 'T2: A | ']);
    const t1 = tanker(plan, 'T1');
    const [first] = plan.construction.schedules(t1.pair.tanker, t1.trips);
    expect(first.arrivals).toEqual([306]);
  });

  it('moves a station to an empty first trip, or to the empty second trip of a tanker in use', () => {
    const make = () =>
      planState(kitProblem(two([st('A', 5, 0), st('B', 6, 0)])), {
        T1: [['A', 'B'], []],
        T2: [[], []],
      });
    const first = make();
    expect(tryMove(first, relocate(first, ['T1', 0, 1], ['T2', 0, 0]), true)).toBe(true);
    expect(tripsOf(first)).toEqual(['T1: A | ', 'T2: B | ']);
    const second = make();
    expect(tryMove(second, relocate(second, ['T1', 0, 1], ['T1', 1, 0]), true)).toBe(true);
    expect(tripsOf(second)).toEqual(['T1: A | B', 'T2:  | ']);
  });

  it('never lists a move to the second trip of a tanker whose first is, or would become, empty', () => {
    const plan = planState(kitProblem(two([st('A', 5, 0)])), { T1: [['A'], []], T2: [[], []] });
    const targets = movesOf(plan.construction.tankers).map((m) =>
      m.kind === 'two_opt' ? m.kind : `${m.kind} ${m.target.pair.tanker.tankerId}/${m.targetTrip}`,
    );
    expect(targets).toEqual(['relocate T2/0', 'whole_trip T2/0']);
  });
});

describe('whole trip: a trip to another tanker, or two trips swapped', () => {
  const near = [st('A', 5, 0), st('B', 6, 0), st('C', 0, 30)];

  it('moves a trip to an empty, cheaper tanker', () => {
    const plan = planState(kitProblem(two(near, [0.35, 0.3])), {
      T1: [['A', 'B', 'C'], []],
      T2: [[], []],
    });
    expect(tryMove(plan, whole(plan, ['T1', 0], ['T2', 0]))).toBe(true);
    expect(tripsOf(plan)).toEqual(['T1:  | ', 'T2: A B C | ']);
  });

  it('swaps two trips when the longer one goes to the cheaper tanker, and not back', () => {
    const plan = planState(kitProblem(two(near, [0.35, 0.3])), {
      T1: [['C'], []],
      T2: [['A', 'B'], []],
    });
    const move = () => whole(plan, ['T1', 0], ['T2', 0]);
    expect(tryMove(plan, move())).toBe(true);
    expect(tripsOf(plan)).toEqual(['T1: A B | ', 'T2: C | ']);
    expect(tryMove(plan, move())).toBe(false);
  });

  it('promotes the second trip of the tanker that gives its first', () => {
    const plan = planState(kitProblem(two(near)), { T1: [['A'], ['B']], T2: [['C'], []] });
    expect(tryMove(plan, whole(plan, ['T1', 0], ['T2', 1]), true)).toBe(true);
    expect(tripsOf(plan)).toEqual(['T1: B | ', 'T2: C | A']);
  });

  it('swaps the two trips of one tanker', () => {
    const plan = planState(kitProblem(two(near)), { T1: [['A'], ['C']], T2: [[], []] });
    expect(tryMove(plan, whole(plan, ['T1', 0], ['T1', 1]), true)).toBe(true);
    expect(tripsOf(plan)).toEqual(['T1: C | A', 'T2:  | ']);
  });

  it('refused by the capacity of the other tanker, and by the window of the second trip', () => {
    const small = (sizeL: number): KitProblem => ({
      ...two([st('A', 5, 0, 6000)]),
      tankers: [
        { id: 'T1', home: 'W1', sizes: [10_000] },
        { id: 'T2', home: 'W1', sizes: [sizeL] },
      ],
    });
    const trips: KitTrips = { T1: [['A'], []], T2: [[], []] };
    refused(small(5900), small(6000), trips, (p) => whole(p, ['T1', 0], ['T2', 0]));
    // A as T2's second trip: B back at 05:30, reload, A at 06:05.
    const late = (close: number) => two([st('A', 5, 0, 1000, { close }), st('B', 6, 0)]);
    refused(late(364), late(365), { T1: [['A'], []], T2: [['B'], []] }, (p) =>
      whole(p, ['T1', 0], ['T2', 1]),
    );
  });

  it('lists each pair of trips once', () => {
    const plan = planState(kitProblem(two(near)), { T1: [['A'], ['B']], T2: [['C'], []] });
    const pairs = movesOf(plan.construction.tankers).filter((m) => m.kind === 'whole_trip');
    // T1/1–T1/2, T1/1–T2/1, T1/1–T2/2, T1/2–T2/1, T1/2–T2/2; not T2/1 with its own empty second trip.
    expect(pairs).toHaveLength(5);
  });
});

const never = { seed: 42, maxEvals: 200_000, shouldStop: () => false };

describe('exchange: two stations of two trips change places', () => {
  it('each takes the position of the other', () => {
    const k = two([st('A', 5, 0), st('B', 6, 0), st('C', 7, 0), st('D', 8, 0), st('E', 9, 0)]);
    const plan = planState(kitProblem(k), { T1: [['A', 'B', 'C'], []], T2: [['D', 'E'], []] });
    expect(tryMove(plan, exchange(plan, ['T1', 0, 1], ['T2', 0, 0]), true)).toBe(true);
    expect(tripsOf(plan)).toEqual(['T1: A D C | ', 'T2: B E | ']);
    expect(plan.construction.evaluations).toBe(1);
  });

  // Four orders of 5,000 L and trips of 10,000 L: A and B lie 20 km east, C and D 20 km west.
  const full = [
    st('A', 20, 5, 5000),
    st('B', 20, 6, 5000),
    st('C', -20, 5, 5000),
    st('D', -20, 6, 5000),
  ];
  const one: Partial<KitProblem> = { tankers: [{ id: 'T1', home: 'W1', sizes: [10_000] }] };
  const cases: [string, KitProblem, KitTrips, ['T1' | 'T2', 0 | 1], string[]][] = [
    [
      'of two tankers',
      two(full),
      { T1: [['A', 'C'], []], T2: [['B', 'D'], []] },
      ['T2', 0],
      ['T1: A B | ', 'T2: C D | '],
    ],
    [
      'of one tanker',
      oneDepot(full, one),
      {
        T1: [
          ['A', 'C'],
          ['B', 'D'],
        ],
      },
      ['T1', 1],
      ['T1: A B | C D'],
    ],
  ];

  it.each(cases)('two full trips %s: only an exchange helps', (_name, k, trips, to, after) => {
    const plan = planState(kitProblem(k), trips);
    const start = tripsOf(plan);
    const others = movesOf(plan.construction.tankers).filter((m) => m.kind !== 'exchange');
    expect(others.length).toBeGreaterThan(0);
    for (const move of others) expect(tryMove(plan, move)).toBe(false);
    expect(tripsOf(plan)).toEqual(start);
    const move = () => exchange(plan, ['T1', 0, 1], [...to, 0]);
    expect(tryMove(plan, move())).toBe(true);
    expect(tripsOf(plan)).toEqual(after);
    // Back again costs more: refused by the search, allowed in a shake.
    expect(tryMove(plan, move())).toBe(false);
    expect(tripsOf(plan)).toEqual(after);
    expect(tryMove(plan, move(), true)).toBe(true);
    expect(tripsOf(plan)).toEqual(start);
  });

  it.each(cases)(
    'full trips %s: the same seed gives the same plan, whatever the order of the input',
    (_name, k, trips) => {
      const problem = kitProblem(k);
      const shuffled: RoutingProblem = {
        ...problem,
        stations: [...problem.stations].reverse(),
        tankers: [...problem.tankers].reverse(),
        drivers: [...problem.drivers].reverse(),
      };
      for (const seed of [1, 2, 3]) {
        const [a, b, c] = [problem, problem, shuffled].map((p) => {
          const plan = planState(p, trips);
          improve(plan, { ...never, seed });
          return { trips: tripsOf(plan), km: km(plan), evaluations: plan.construction.evaluations };
        });
        expect(b).toEqual(a);
        expect(c).toEqual(a);
        // East and west apart: 2 × (√425 + 1 + √436) km, each distance rounded to 0.01.
        expect(a!.km).toBe(2 * (2062 + 100 + 2088));
      }
    },
  );

  it('refused by the capacity of one of the trips', () => {
    const trips: KitTrips = { T1: [['A'], []], T2: [['B', 'C'], []] };
    const k = (litres: number) => two([st('A', 5, 0, 6000), st('B', 6, 0), st('C', 7, 0, litres)]);
    refused(k(4100), k(4000), trips, (p) => exchange(p, ['T1', 0, 0], ['T2', 0, 0]));
  });

  it('refused by the compartments, although the litres fit', () => {
    const trips: KitTrips = { T1: [['A'], []], T2: [['B', 'C'], []] };
    const k = (f: string) => two([fuel('A', 5, 'P95'), fuel('B', 6, f), fuel('C', 7, f)]);
    refused(k('DIESEL'), k('P95'), trips, (p) => exchange(p, ['T1', 0, 0], ['T2', 0, 0]));
  });

  it('refused by a window at the new position', () => {
    // After C (05:05, 18 minutes there, 15 km back past W1), A is reached at 05:38 instead of 05:10.
    const trips: KitTrips = { T1: [['A'], []], T2: [['C', 'B'], []] };
    const k = (close: number) =>
      two([st('A', -10, 0, 1000, { close }), st('B', 10, 0), st('C', 5, 0)]);
    refused(k(337), k(338), trips, (p) => exchange(p, ['T1', 0, 0], ['T2', 0, 1]));
  });

  // With A (20 km) instead of B (5 km) on the first trip: back at 05:58, reload, C (10 km) at 06:38.
  it.each<[string, KitTrips, (p: PlanState) => Move]>([
    [
      'of the target tanker',
      { T1: [['A'], []], T2: [['B'], ['C']] },
      (p) => exchange(p, ['T1', 0, 0], ['T2', 0, 0]),
    ],
    [
      'of the first tanker',
      { T1: [['B'], ['C']], T2: [['A'], []] },
      (p) => exchange(p, ['T1', 0, 0], ['T2', 0, 0]),
    ],
    [
      'of the same tanker',
      { T1: [['B'], ['C', 'A']], T2: [[], []] },
      (p) => exchange(p, ['T1', 0, 0], ['T1', 1, 1]),
    ],
  ])('refused by the second trip %s, which would leave too late', (_name, trips, move) => {
    const k = (close: number) =>
      two([st('A', 20, 0), st('B', 5, 0), st('C', 0, 10, 1000, { close })]);
    refused(k(397), k(398), trips, move);
  });

  it('left out for a comparison, the search cannot leave two full trips of one tanker', () => {
    const [, k, trips] = cases[1]!;
    const searched = (without: MoveKind[]) => {
      const plan = planState(kitProblem(k), trips);
      improve(plan, never, new Set(without));
      return tripsOf(plan);
    };
    expect(searched(['exchange'])).toEqual(['T1: A C | B D']);
    expect(searched([])).not.toEqual(['T1: A C | B D']);
  });

  it('lists each pair of stations of two trips once', () => {
    const k = two([st('A', 5, 0), st('B', 6, 0), st('C', 7, 0), st('D', 8, 0)]);
    const plan = planState(kitProblem(k), { T1: [['A', 'B'], ['C']], T2: [['D'], []] });
    const pairs = movesOf(plan.construction.tankers).flatMap((m) =>
      m.kind === 'exchange'
        ? [
            m.tanker.trips[m.trip][m.index]!.stationId +
              m.target.trips[m.targetTrip][m.targetIndex]!.stationId,
          ]
        : [],
    );
    expect(pairs).toEqual(['AC', 'BC', 'AD', 'BD', 'CD']);
  });
});

describe('the shake takes stations out and inserts the unserved ones first', () => {
  // One 10,000 L compartment and windows that close at 05:30: only one of the two orders can be delivered.
  const close = { close: 330 };
  const urgent = (f: string): KitStation => ({
    id: 'S1',
    x: 5,
    y: 0,
    fuels: [{ fuel: f, litres: 8000 }],
    ...close,
  });
  const single = (first: KitStation, stock: Record<string, number>): KitProblem =>
    oneDepot([first, st('S2', 6, 0, 8000, close)], {
      warehouses: [{ id: 'W1', x: 0, y: 0, stock }],
      tankers: [{ id: 'T1', home: 'W1', sizes: [10_000] }],
    });

  it('a higher priority takes the place of a lower one, with the stock given back', () => {
    const plan = planState(kitProblem(single(urgent('P95'), { P95: 8000 })), { T1: [['S2'], []] });
    expect(plan.ctx.ledger.remaining('W1', 'P95')).toBe(0);
    expect(improve(plan, never)).toBe(false);
    expect(tripsOf(plan)).toEqual(['T1: S1 | ']);
    expect(plan.ctx.ledger.remaining('W1', 'P95')).toBe(0);
    expect(plan.rows.get('S1')).toEqual({ unserved: [], fallbacks: [] });
    expect(plan.rows.get('S2')!.unserved.map((u) => u.reason)).toEqual([
      { code: 'no_stock', warehouseId: null },
    ]);
  });

  it('is refused when the stock given back makes a fallback of another warehouse untrue', () => {
    // S3 comes from W2 because W1 has no P95 left. S1 (Diesel) instead of S2 would leave 8,000 L there.
    const k = single(urgent('DIESEL'), { P95: 8000, DIESEL: 8000 });
    k.warehouses.push({ id: 'W2', x: 40, y: 0, stock: { P95: 9000 } });
    k.stations.push(st('S3', 10, 0));
    k.tankers.push({ id: 'T2', home: 'W2', sizes: [10_000] });
    k.drivers = { D1: 'W1', D2: 'W2' };
    const make = (fallback: boolean) => {
      const plan = planState(kitProblem(k), { T1: [['S2'], []], T2: [['S3'], []] });
      if (fallback)
        plan.rows.set('S3', {
          unserved: [],
          fallbacks: [
            { stationId: 'S3', fuelTypeId: 'P95', warehouseId: 'W2', nearestWarehouseId: 'W1' },
          ],
        });
      improve(plan, never);
      return tripsOf(plan)[0];
    };
    expect(make(true)).toBe('T1: S2 | ');
    expect(make(false)).toBe('T1: S1 | ');
  });
});

describe('when the search stops', { timeout: 60_000 }, () => {
  const cost = new Alg05CostCalculator();
  const solve = (problem: RoutingProblem, options: SolveOptions = {}): RoutingResult => {
    const outcome = new InsertionLocalSearchPlanner(cost).solve(problem, options);
    if (outcome.kind !== 'plan') throw new Error('expected a plan');
    expect(new HardRulePlanValidator().check(problem, outcome.result)).toEqual([]);
    return outcome.result;
  };
  // 14 orders of two fuels around two warehouses with little stock; some stations cannot be served.
  const around = (x: number, y: number): KitProblem => ({
    warehouses: [
      { id: 'W1', x: -5, y: 0, stock: { P95: 40_000, DIESEL: 12_000 } },
      { id: 'W2', x: x, y: y, stock: { P95: 25_000, DIESEL: 6000 } },
    ],
    stations: Array.from({ length: 14 }, (_, i) => ({
      id: `S${String(i + 1).padStart(2, '0')}`,
      x: ((i * 37) % 59) - 29,
      y: ((i * 53) % 61) - 30,
      fuels: [
        { fuel: 'P95', litres: 2000 + ((i * 1700) % 7000), hours: 6 + ((i * 13) % 90) },
        ...(i % 3 === 0 ? [{ fuel: 'DIESEL', litres: 2000 + ((i * 900) % 5000), hours: 30 }] : []),
      ],
      close: 420 + ((i * 59) % 300),
    })),
    tankers: [
      { id: 'T1', home: 'W1', sizes: [8000, 8000], consumption: 0.35 },
      { id: 'T2', home: 'W1', sizes: [10_000, 6000], consumption: 0.3 },
      { id: 'T3', home: 'W2', sizes: [9000, 9000] },
    ],
    drivers: { D1: 'W1', D2: 'W1', D3: 'W2' },
  });
  const problem = kitProblem(around(6, 3));

  it('5,000 evaluations after its last better plan, counted from the construction', () => {
    // Two stations on one line: the construction (3 evaluations) is already the best plan.
    const r = solve(kitProblem(oneDepot([st('S1', 10, 0), st('S2', 20, 0)])));
    expect(r.stats).toEqual({ evaluations: 3 + IDLE_EVALS, timeLimited: false });
  });

  it.each([0, 1, 199_999, 200_000])('budget %i: a complete, valid plan', (maxEvals) => {
    const alone = solve(problem, { maxEvals: 0 }).stats.evaluations;
    const r = solve(problem, { maxEvals });
    expect(r.stats.timeLimited).toBe(false);
    expect(r.stats.evaluations).toBeLessThanOrEqual(Math.max(alone, maxEvals));
    if (maxEvals <= 1) expect(r.stats.evaluations).toBe(alone);
  });

  it('shouldStop() is asked every 1,000 evaluations; when it fires, the plan is valid and timeLimited', () => {
    const alone = solve(problem, { maxEvals: 0 }).stats.evaluations;
    let asked = 0;
    const r = solve(problem, { shouldStop: () => ++asked === 3 });
    expect(asked).toBe(3);
    expect(r.stats.timeLimited).toBe(true);
    // A rebuild is one step of several evaluations, so each question can come a little later.
    expect(r.stats.evaluations).toBeGreaterThanOrEqual(alone + 3000);
    expect(r.stats.evaluations).toBeLessThan(alone + 4000);
  });

  it('anywhere: the plan is valid and never worse than with a smaller budget (one warehouse)', () => {
    const k = around(6, 3);
    const one = kitProblem({
      ...k,
      warehouses: k.warehouses.slice(0, 1),
      tankers: k.tankers.slice(0, 2),
      drivers: { D1: 'W1', D2: 'W1' },
    });
    const n = one.stations.length;
    const keys = (r: RoutingResult) => {
      const stops = new Map(r.routes.flatMap((x) => x.stops.map((s) => [s.stationId, s])));
      let [stockouts, left] = [0, 0];
      for (const s of one.stations) {
        const stop = stops.get(s.stationId);
        const missed = s.fuels.some(
          (f) =>
            f.riskLevel === 'high' && !stop?.quantities.some((q) => q.fuelTypeId === f.fuelTypeId),
        );
        if (missed || (stop && stop.arrivalMin > s.stockoutMin!)) stockouts++;
        if (!stop) left += n + 1 - s.rank;
      }
      return [stockouts, left, r.cost!.storedUsd];
    };
    let before = keys(solve(one, { maxEvals: 0 }));
    const first = before;
    for (let maxEvals = 50; maxEvals <= 6000; maxEvals += 170) {
      const now = keys(solve(one, { maxEvals }));
      const change = now.map((v, i) => v - before[i]!).find((d) => d !== 0) ?? 0;
      expect(change, `budget ${maxEvals}`).toBeLessThanOrEqual(0);
      before = now;
    }
    expect(before).not.toEqual(first);
  });

  it('every seed gives a valid plan, and the same seed the same bytes', () => {
    for (const seed of [1, 2, 3]) {
      const a = JSON.stringify(solve(problem, { seed }));
      expect(JSON.stringify(solve(problem, { seed }))).toBe(a);
    }
  });
});
