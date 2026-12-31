import { describe, expect, it } from 'vitest';
import { planState, tripsOf } from '../../testing/plan-kit';
import { type KitProblem, type KitStation, kitProblem, oneDepot } from '../../testing/routing-kit';
import { tryMove } from './local-search';
import type { Move } from './moves';
import {
  emptyFuels,
  type PlanState,
  reinsert,
  removeStop,
  retryStation,
  stockReasonsHold,
} from './placement';

const st = (
  id: string,
  x: number,
  litres: number,
  extra: Partial<KitStation> = {},
): KitStation => ({ id, x, y: 0, fuels: [{ fuel: 'P95', litres }], ...extra });
const station = (plan: PlanState, id: string) => plan.ctx.net.station(id);
const stopOf = (plan: PlanState, id: string) =>
  plan.construction.tankers.flatMap((t) => t.trips.flat()).find((s) => s.stationId === id)!;
const p95 = (litres: number) => [{ fuelTypeId: 'P95', requestedL: litres, litres }];

/** W1 and W2 with one tanker each; W1's has a single 10,000 L compartment. */
const depots = (stations: KitStation[], w1: number, w2 = 50_000): KitProblem => ({
  warehouses: [
    { id: 'W1', x: 0, y: 0, stock: { P95: w1 } },
    { id: 'W2', x: 30, y: 0, stock: { P95: w2 } },
  ],
  stations,
  tankers: [
    { id: 'T1', home: 'W1', sizes: [10_000] },
    { id: 'T2', home: 'W2', sizes: [10_000] },
  ],
  drivers: { D1: 'W1', D2: 'W2' },
});

describe('the retry of a station with no stop: allocated again with the stock left now', () => {
  // T1's first trip is full with A and B, and C (window until 05:30) can only be on a first trip.
  const k = oneDepot([st('A', 5, 5000), st('B', 6, 5000), st('C', 7, 5000, { close: 330 })], {
    tankers: [{ id: 'T1', home: 'W1', sizes: [10_000] }],
  });

  it('places a station refused before, once a move has made room', () => {
    const plan = planState(kitProblem(k), { T1: [['A', 'B'], []] });
    expect(retryStation(plan, station(plan, 'C'))).toBeNull();
    const t1 = plan.construction.tankers[0]!;
    const toSecond: Move = {
      kind: 'relocate',
      tanker: t1,
      trip: 0,
      index: 1,
      target: t1,
      targetTrip: 1,
      position: 0,
    };
    expect(tryMove(plan, toSecond, true)).toBe(true);
    const left = plan.ctx.ledger.remaining('W1', 'P95');
    expect(retryStation(plan, station(plan, 'C'))).toBe(t1);
    expect(tripsOf(plan)[0]).toMatch(/^T1: (A C|C A) \| B$/);
    expect(plan.ctx.ledger.remaining('W1', 'P95')).toBe(left - 5000);
    expect(plan.rows.get('C')).toEqual({ unserved: [], fallbacks: [] });
  });

  it('gives the litres left when its stock was partly taken in between', () => {
    const plan = planState(kitProblem(depots([st('A', 5, 5000)], 9000)), {});
    plan.ctx.ledger.take('W1', p95(6050));
    expect(retryStation(plan, station(plan, 'A'))).not.toBeNull();
    expect(stopOf(plan, 'A').quantities).toEqual([
      { fuelTypeId: 'P95', requestedL: 5000, litres: 2900 },
    ]);
  });

  it('goes to the next warehouse, with its fallback, when its own ran out in between', () => {
    const plan = planState(kitProblem(depots([st('A', 5, 5000)], 9000)), {});
    plan.ctx.ledger.take('W1', p95(9000));
    expect(retryStation(plan, station(plan, 'A'))!.pair.tanker.tankerId).toBe('T2');
    expect(plan.rows.get('A')!.fallbacks).toEqual([
      { stationId: 'A', fuelTypeId: 'P95', warehouseId: 'W2', nearestWarehouseId: 'W1' },
    ]);
  });

  it('gives the reason window when the only obstacle is that another stop would come too late', () => {
    // U runs dry at 05:35. N opens the way until 05:10 only, so N must come first, and U is then late.
    const make = (hours: number) =>
      planState(
        kitProblem(
          oneDepot([
            { ...st('U', 20, 1000), fuels: [{ fuel: 'P95', litres: 1000, hours }] },
            st('N', 10, 1000, { close: 310 }),
          ]),
        ),
        { T1: [['U'], []] },
      );
    const plan = make(335 / 60); // N first: 10 + 18 + 10 minutes, U at 05:38
    plan.rows.set('N', {
      unserved: [
        {
          stationId: 'N',
          fuelTypeId: 'P95',
          reason: { code: 'capacity', warehouseId: 'W1', needL: 1000, maxFreeL: 0 },
        },
      ],
      fallbacks: [],
    });
    expect(retryStation(plan, station(plan, 'N'))).toBeNull();
    expect(tripsOf(plan)).toEqual(['T1: U | ']);
    expect(plan.rows.get('N')!.unserved.map((u) => u.reason)).toEqual([
      { code: 'window', warehouseId: 'W1' },
    ]);
    // Three minutes later, U is in time and N is placed: the late stop was the only obstacle.
    const free = make(338 / 60);
    expect(retryStation(free, station(free, 'N'))).not.toBeNull();
    expect(tripsOf(free)).toEqual(['T1: N U | ']);
  });
});

describe('taking a stop out and inserting it again', () => {
  it('gives the stock back; an emptied first trip is replaced by the second', () => {
    const plan = planState(kitProblem(depots([st('A', 5, 6000), st('B', 6, 6000)], 20_000)), {
      T1: [['A'], ['B']],
    });
    expect(removeStop(plan, plan.construction.tankers[0]!, stopOf(plan, 'A'))).toBe(true);
    expect(tripsOf(plan)[0]).toBe('T1: B | ');
    expect(plan.ctx.ledger.remaining('W1', 'P95')).toBe(14_000);
  });

  it('is refused, with nothing changed, when the direct road is slower and the next stop would be late', () => {
    const problem = kitProblem(
      depots([st('A', 5, 1000), st('B', 6, 1000, { close: 330 })], 20_000),
    );
    const { points, minutes } = problem.matrix;
    (minutes[points.indexOf('W1')] as number[])[points.indexOf('B')] = 31;
    const plan = planState(problem, { T1: [['A', 'B'], []] });
    expect(removeStop(plan, plan.construction.tankers[0]!, stopOf(plan, 'A'))).toBe(false);
    expect(tripsOf(plan)[0]).toBe('T1: A B | ');
    expect(plan.ctx.ledger.remaining('W1', 'P95')).toBe(18_000);
  });

  it('does not insert a station that Eq. 18 now sends to another warehouse', () => {
    const plan = planState(kitProblem(depots([st('A', 5, 5000)], 9000)), {});
    plan.ctx.ledger.take('W1', p95(9000));
    const rows = plan.rows.get('A');
    expect(reinsert(plan, 'W1', station(plan, 'A'))).toBe(false);
    expect(plan.rows.get('A')).toBe(rows);
    expect(reinsert(plan, 'W2', station(plan, 'A'))).toBe(true);
  });
});

describe('stock given back never makes a reason, a fallback or a reduced quantity untrue', () => {
  const base = () =>
    planState(kitProblem(depots([st('A', 5, 5000), st('B', 25, 5000)], 5000)), {
      T1: [['A'], []],
    });
  const noStock = (warehouseId: string | null) => ({
    unserved: [
      { stationId: 'B', fuelTypeId: 'P95', reason: { code: 'no_stock' as const, warehouseId } },
    ],
    fallbacks: [],
  });

  it('lists the fuels a warehouse has less than 100 L of', () => {
    const plan = base();
    expect(emptyFuels(plan, 'W1')).toEqual(['P95']);
    expect(emptyFuels(plan, 'W2')).toEqual([]);
  });

  it('holds when nothing was refilled, or when nothing depends on it', () => {
    const plan = base();
    expect(stockReasonsHold(plan, 'W1', ['P95'])).toBe(true);
    plan.rows.set('B', noStock('W1'));
    expect(stockReasonsHold(plan, 'W1', [])).toBe(true);
  });

  it('a no_stock reason depends on the warehouse it names, or on every one', () => {
    const plan = base();
    for (const [named, holds] of [
      ['W1', false],
      [null, false],
      ['W2', true],
    ] as const) {
      plan.rows.set('B', noStock(named));
      expect(stockReasonsHold(plan, 'W1', ['P95']), String(named)).toBe(holds);
    }
  });

  it('a fallback depends only on the closer warehouses', () => {
    const plan = base();
    const fallback = (stationId: string, warehouseId: string, nearestWarehouseId: string) =>
      plan.rows.set(stationId, {
        unserved: [],
        fallbacks: [{ stationId, fuelTypeId: 'P95', warehouseId, nearestWarehouseId }],
      });
    fallback('A', 'W2', 'W1');
    expect(stockReasonsHold(plan, 'W1', ['P95'])).toBe(false);
    plan.rows.set('A', { unserved: [], fallbacks: [] });
    fallback('B', 'W1', 'W2'); // W1 is the farther one of B
    expect(stockReasonsHold(plan, 'W1', ['P95'])).toBe(true);
  });

  it('a reduced quantity depends on its own warehouse', () => {
    const plan = base();
    const t1 = plan.construction.tankers[0]!;
    const stop = t1.trips[0][0]!;
    t1.trips = [
      [{ ...stop, quantities: [{ fuelTypeId: 'P95', requestedL: 5000, litres: 4000 }] }],
      [],
    ];
    expect(stockReasonsHold(plan, 'W1', ['P95'])).toBe(false);
    expect(stockReasonsHold(plan, 'W2', ['P95'])).toBe(true);
  });
});
