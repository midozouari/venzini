import { describe, expect, it } from 'vitest';
import { planObjective, planState } from '../../testing/plan-kit';
import { type KitProblem, type KitStation, kitProblem, oneDepot } from '../../testing/routing-kit';
import { compareObjective, type Objective } from './objective';

const o = (stockouts: number, priorityLeft: number, cost: number, fixedLeft = 0): Objective => ({
  fixedLeft,
  stockouts,
  priorityLeft,
  cost,
});
const at = (id: string, x: number, hours: number | null, litres = 1000): KitStation => ({
  id,
  x,
  y: 0,
  fuels: [{ fuel: 'P95', litres, hours }],
});
/** The kit's order, with the ranks 1, 2, 3… of ALG-03. */
const ranked = (k: KitProblem) => {
  const p = kitProblem(k);
  return { ...p, stations: p.stations.map((s, i) => ({ ...s, rank: i + 1 })) };
};
const value = (k: KitProblem, first: string[]) =>
  planObjective(planState(ranked(k), { T1: [first, []] }));

describe('Equation 23: compared key by key, lower is better', () => {
  it('each key decides alone when the ones before it are equal', () => {
    expect(compareObjective(o(1, 0, 0), o(2, 0, 0))).toBeLessThan(0);
    expect(compareObjective(o(1, 3, 0), o(1, 4, 0))).toBeLessThan(0);
    expect(compareObjective(o(1, 3, 10), o(1, 3, 11))).toBeLessThan(0);
    expect(compareObjective(o(1, 3, 10), o(1, 3, 10))).toBe(0);
  });

  it('litres fixed by the manager come before everything else (P7)', () => {
    expect(compareObjective(o(9, 9, 9), o(0, 0, 0, 1))).toBeLessThan(0);
  });

  it('cost never outweighs a stockout or a station left out, and priority never outweighs a stockout', () => {
    expect(compareObjective(o(0, 0, 1e15), o(1, 0, 0))).toBeLessThan(0);
    expect(compareObjective(o(0, 0, 1e15), o(0, 1, 0))).toBeLessThan(0);
    expect(compareObjective(o(0, 1e6, 0), o(1, 0, 0))).toBeLessThan(0);
  });
});

describe('key 1: projected stockouts', () => {
  // The tanker leaves at 05:00 and drives 1 km a minute; the tank runs dry at 06:00.
  it('an arrival exactly at the stockout time is not a stockout, one minute later is', () => {
    expect(value(oneDepot([at('S1', 60, 6)]), ['S1']).stockouts).toBe(0);
    expect(value(oneDepot([at('S1', 61, 6)]), ['S1']).stockouts).toBe(1);
  });

  it('a station without a stockout time is never late', () => {
    expect(value(oneDepot([at('S1', 61, null)]), ['S1']).stockouts).toBe(0);
  });

  it('counts a high-risk station with no stop, not a medium-risk one', () => {
    const k = oneDepot([at('S1', 5, 23), at('S2', 6, 24)]);
    expect(value(k, [])).toEqual(o(1, 3, 0)); // ranks 1 and 2 of 2: (3 − 1) + (3 − 2)
  });

  it('counts a station once when it is late and misses a high-risk fuel', () => {
    const s1: KitStation = {
      ...at('S1', 61, 6),
      fuels: [
        { fuel: 'P95', litres: 1000, hours: 6 },
        { fuel: 'DIESEL', litres: 1000, hours: 7 },
      ],
    };
    const plan = planState(kitProblem(oneDepot([s1])), { T1: [['S1'], []] });
    const t = plan.construction.tankers[0]!;
    const stop = t.trips[0][0]!;
    t.trips = [
      [{ ...stop, quantities: stop.quantities.filter((q) => q.fuelTypeId === 'P95') }],
      [],
    ];
    expect(planObjective(plan).stockouts).toBe(1);
  });
});

describe('key 2: priority left unserved', () => {
  it('adds n + 1 − rank per station with no stop; a station that asks for nothing does not count', () => {
    const k = oneDepot([at('S1', 5, 90), at('S2', 6, 90), at('S3', 7, 90, 0), at('S4', 8, 90)]);
    expect(value(k, ['S2']).priorityLeft).toBe(4 + 1); // S1 (rank 1) and S4 (rank 4) of 4
  });
});

describe('key 0: litres fixed by the manager (P7)', () => {
  it('counts the fixed fuels a station does not get, a fuel set to 0 never', () => {
    const fuel = (name: string, fixed: number) => ({ fuel: name, litres: 1000, hours: 90, fixed });
    const k = oneDepot([
      { ...at('S1', 5, 90), fuels: [fuel('P95', 700), fuel('DIESEL', 0)] },
      { ...at('S2', 6, 90), fuels: [fuel('P95', 700), fuel('DIESEL', 800)] },
      at('S3', 7, 90),
    ]);
    expect(value(k, []).fixedLeft).toBe(1 + 2);
    expect(value(k, ['S1']).fixedLeft).toBe(2);
  });
});

describe('ranks with a gap: the manager rejected a station (P7)', () => {
  it('leaving a station out never counts as a gain', () => {
    const problem = ranked(oneDepot([at('S1', 5, 90), at('S2', 6, 90), at('S3', 7, 90)]));
    const left = { ...problem, stations: problem.stations.filter((s) => s.stationId === 'S3') };
    expect(planObjective(planState(left, {})).priorityLeft).toBe(1);
  });
});

describe('key 3: the exact cost, or the km when a cost is missing (ERR-DATA-03)', () => {
  const far = [at('S1', 10, 90)];
  const tanker = (id: string, consumption: number | null) => ({
    id,
    home: 'W1',
    sizes: [10_000],
    consumption,
  });

  it('is km × consumption × price, not rounded', () => {
    // 20 km × 0.35 L/km × $1.90 = $13.30, in 10⁻⁹ dollars.
    expect(value(oneDepot(far), ['S1']).cost).toBe(13_300_000_000);
  });

  it('is the km without a price, or without the consumption of one paired tanker', () => {
    expect(value(oneDepot(far, { price: null }), ['S1']).cost).toBe(2000);
    const tankers = [tanker('T1', 0.35), tanker('T2', null)];
    const paired = { D1: 'W1', D2: 'W1' };
    expect(value(oneDepot(far, { tankers, drivers: paired }), ['S1']).cost).toBe(2000);
    // T2 has no driver: it can carry no trip, so its missing consumption does not matter.
    expect(value(oneDepot(far, { tankers }), ['S1']).cost).toBe(13_300_000_000);
  });
});
