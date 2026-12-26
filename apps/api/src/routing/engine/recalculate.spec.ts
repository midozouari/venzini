// P7 Build 1: a reorder or a move calculated again (ALG-06, FR-55 to FR-57): the touched tankers only, the time
// rule of a new plan, the second trip after the first, the 22:00 limit and the emptied trips. White box.
import { describe, expect, it } from 'vitest';
import { Alg05CostCalculator } from '../../cost/engine/cost-calculator';
import { type KitTrips, planOf, tripTexts } from '../../testing/plan-kit';
import { kitProblem, type KitStation, oneDepot } from '../../testing/routing-kit';
import { moveStop, type StopMove } from './recalculate';
import type { RoutingProblem, RoutingResult, TripRef } from './routing-types';

const cost = new Alg05CostCalculator();
const trip = (tankerId: string, tripNo: 1 | 2): TripRef => ({ tankerId, tripNo });
const p95 = (id: string, x: number, y: number, litres = 5000): KitStation => ({
  id,
  x,
  y,
  fuels: [{ fuel: 'P95', litres }],
});

function moved(problem: RoutingProblem, plan: RoutingResult, move: StopMove): RoutingResult {
  const outcome = moveStop(problem, cost, plan, move);
  if (outcome.kind !== 'plan') throw new Error(outcome.kind);
  return outcome.result;
}

const twoTankers = {
  tankers: ['T1', 'T2'].map((id) => ({ id, home: 'W1', sizes: [10_000, 10_000, 10_000] })),
  drivers: { D1: 'W1', D2: 'W1' },
};

describe('moveStop', () => {
  const problem = kitProblem(
    oneDepot(
      [p95('A', 10, 0), p95('B', 20, 0), p95('C', 30, 5), p95('D', -10, 0), p95('E', 0, 12)],
      twoTankers,
    ),
  );
  const trips: KitTrips = {
    T1: [['A', 'B', 'C'], ['D']],
    T2: [['E'], []],
  };
  const plan = planOf(problem, trips);

  it.each([
    [1, 'T1/1: B A C'],
    [2, 'T1/1: A B C'],
    [3, 'T1/1: A C B'],
    [4, 'T1/1: A C B'],
    [5, 'T1/1: A C B'],
  ])('puts a stop at position %i of its own trip (n = 3): %s', (position, first) => {
    const result = moved(problem, plan, { stationId: 'B', to: trip('T1', 1), position });
    expect(tripTexts(result)[0]).toBe(first);
    expect(result.routes[0]!.stops.map((s) => s.order)).toEqual([1, 2, 3]);
  });

  it.each([
    [1, 'T2/1: B E'],
    [2, 'T2/1: E B'],
    [3, 'T2/1: E B'],
  ])('puts a stop at position %i of another trip (n = 1): %s', (position, target) => {
    const result = moved(problem, plan, { stationId: 'B', to: trip('T2', 1), position });
    expect(tripTexts(result)).toEqual(['T1/1: A C', 'T1/2: D', target]);
  });

  it('gives the figures the engine gives for the same trips', () => {
    const result = moved(problem, plan, { stationId: 'B', to: trip('T2', 1), position: 1 });
    expect(result).toEqual(
      planOf(problem, {
        T1: [['A', 'C'], ['D']],
        T2: [['B', 'E'], []],
      }),
    );
  });

  it('leaves the other tankers exactly as they were, and moves the second trip with the first', () => {
    const reordered = moved(problem, plan, { stationId: 'C', to: trip('T1', 1), position: 1 });
    expect(reordered.routes[2]).toBe(plan.routes[2]);
    const [first, second] = reordered.routes;
    expect(first!.returnMin).not.toBe(plan.routes[0]!.returnMin);
    expect(second!.departureMin).toBe(first!.returnMin + 30);
    expect(second!.stops[0]!.arrivalMin).toBe(second!.departureMin + 10);
  });

  it('gives back exactly the first plan after the opposite move', () => {
    const there = moved(problem, plan, { stationId: 'A', to: trip('T2', 1), position: 2 });
    expect(there).not.toEqual(plan);
    expect(moved(problem, there, { stationId: 'A', to: trip('T1', 1), position: 1 })).toEqual(plan);
  });

  it('refuses a station without a stop and a trip that is not in the plan', () => {
    const go = (stationId: string, to: TripRef) => () =>
      moveStop(problem, cost, plan, { stationId, to, position: 1 });
    expect(go('Z', trip('T1', 1))).toThrow('No stop of Z');
    expect(go('A', trip('T2', 2))).toThrow('no such trip');
  });
});

describe('emptied trips stay in the plan', () => {
  const problem = kitProblem(oneDepot([p95('A', 10, 0), p95('B', 20, 0)]));
  const plan = planOf(problem, { T1: [['A'], ['B']] });
  const nothing = {
    kmHundredths: 0,
    minutes: 0,
    litres: 0,
    segments: [],
    stops: [],
    cost: { milli: 0, cents: 0, storedUsd: 0, shownUsd: 0 },
  };

  it('an empty first trip: 0 km, 0 min, 0 L, $0, and it does not delay the second', () => {
    const result = moved(problem, plan, { stationId: 'A', to: trip('T1', 2), position: 1 });
    expect(tripTexts(result)).toEqual(['T1/1:', 'T1/2: A B']);
    expect(result.routes[0]).toMatchObject({ ...nothing, driverId: 'D1' });
    expect(result.routes[0]!.compartments.every((c) => c.fuelTypeId === null)).toBe(true);
    // 05:00, as a first trip: no reload to wait for.
    expect(result.routes[1]!.departureMin).toBe(300);
    expect(moved(problem, result, { stationId: 'A', to: trip('T1', 1), position: 1 })).toEqual(
      plan,
    );
  });

  it('an empty second trip, and back', () => {
    const result = moved(problem, plan, { stationId: 'B', to: trip('T1', 1), position: 1 });
    expect(tripTexts(result)).toEqual(['T1/1: B A', 'T1/2:']);
    expect(result.routes[1]).toMatchObject(nothing);
    expect(moved(problem, result, { stationId: 'B', to: trip('T1', 2), position: 1 })).toEqual(
      plan,
    );
  });
});

describe('the second trip and 22:00 (BR-23)', () => {
  // Second trip without C: back at 21:30. C is next to B, so it adds only its unloading time (Eq. 21).
  const withC = (litres: number) =>
    kitProblem(
      oneDepot([p95('A', 225, 0), p95('B', 0, 225), p95('C', 0, 225, litres)], twoTankers),
    );
  const toSecond = (problem: RoutingProblem) =>
    moveStop(problem, cost, planOf(problem, { T1: [['A'], ['B']], T2: [['C'], []] }), {
      stationId: 'C',
      to: trip('T1', 2),
      position: 2,
    });

  it('back at 22:00 is accepted', () => {
    const outcome = toSecond(withC(5000));
    expect(outcome.kind === 'plan' && outcome.result.routes[1]!.returnMin).toBe(1320);
  });

  it('back at 22:01 is refused, naming the tanker', () => {
    expect(toSecond(withC(5100))).toEqual({
      kind: 'late_second_trip',
      tankerId: 'T1',
      returnMin: 1321,
    });
  });

  it('a first trip may end after 22:00 when the second one is empty', () => {
    const problem = kitProblem(oneDepot([p95('A', 500, 0), p95('B', 10, 0)]));
    const plan = planOf(problem, { T1: [['B'], ['A']] });
    const outcome = moveStop(problem, cost, plan, {
      stationId: 'A',
      to: trip('T1', 1),
      position: 2,
    });
    expect(outcome.kind === 'plan' && outcome.result.routes[0]!.returnMin).toBeGreaterThan(1320);
  });
});

describe('a missed window', () => {
  it('leaves at the earliest departure when the window is missed, and waits for no one', () => {
    const problem = kitProblem(
      oneDepot([p95('A', 60, 0), { ...p95('B', 0, 60), open: 300, close: 370 }]),
    );
    const plan = planOf(problem, { T1: [['B', 'A'], []] });
    const result = moved(problem, plan, { stationId: 'B', to: trip('T1', 1), position: 2 });
    expect(result.routes[0]!.departureMin).toBe(300);
    expect(result.routes[0]!.stops[1]!.arrivalMin).toBeGreaterThan(370);
  });
});
