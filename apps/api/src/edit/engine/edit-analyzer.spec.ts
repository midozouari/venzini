// P7 Build 1, ALG-06 (SDD 5.9.6, Eq. 30 to 34; SRS 6.12, FR-61 to FR-63, D-18): each risk type, every boundary
// value of the severities, and nothing reported that the optimal plan already had.
import { describe, expect, it } from 'vitest';
import { planOf } from '../../testing/plan-kit';
import { kitProblem, oneDepot } from '../../testing/routing-kit';
import type {
  PlannedRoute,
  RoutingProblem,
  RoutingResult,
} from '../../routing/engine/routing-types';
import { analyseEdit, type EditRisk } from './edit-analyzer';

type Writable<T> = { -readonly [K in keyof T]: T[K] extends object | null ? Writable<T[K]> : T[K] };
const copy = <T>(value: T) => structuredClone(value) as Writable<T>;

// One stop A, 10 minutes away. Its Petrol 95 lasts 10 h (600 min), its window is 06:40 to 10:20 (400 to 620).
const problem = kitProblem(
  oneDepot([
    {
      id: 'A',
      x: 10,
      y: 0,
      open: 400,
      close: 620,
      fuels: [
        { fuel: 'P95', litres: 5000, hours: 10 },
        { fuel: 'DIESEL', litres: 2000, hours: 50 },
      ],
    },
  ]),
);
const base = planOf(problem, { T1: [['A'], []] });

/** The plan with A reached at this minute; nothing else changes, so only the stop's own risks can appear. */
function reachedAt(arrivalMin: number): RoutingResult {
  const plan = copy(base);
  plan.routes[0]!.stops[0]!.arrivalMin = arrivalMin;
  return plan as RoutingResult;
}
const typesOf = (risks: readonly EditRisk[]) => risks.map((r) => `${r.type} ${r.severity}`);
const between = (optimal: number, edited: number, p: RoutingProblem = problem) =>
  analyseEdit(p, reachedAt(optimal), reachedAt(edited));

describe('RISK-04, late arrival (Eq. 33)', () => {
  // Far from the stockout and the window: neither exists here.
  const free = copy(problem);
  Object.assign(free.stations[0]!, { windowOpenMin: 0, windowCloseMin: 1440 });
  free.stations[0]!.fuels.forEach((f) => (f.hoursToStockout = null));

  it.each([
    [-1, []],
    [0, []],
    [1, ['RISK-04 low']],
    [60, ['RISK-04 low']],
    [61, ['RISK-04 medium']],
    [180, ['RISK-04 medium']],
    [181, ['RISK-04 high']],
  ])('%i minutes later: %j', (late, expected) => {
    const risks = between(410, 410 + late, free as RoutingProblem);
    expect(typesOf(risks)).toEqual(expected);
    if (late > 0)
      expect(risks[0]).toMatchObject({
        stationId: 'A',
        lateMin: late,
        affected: {
          trips: [{ tankerId: 'T1', tripNo: 1 }],
          stations: ['A'],
          segments: [{ tankerId: 'T1', tripNo: 1, index: 0 }],
        },
      });
  });
});

describe('RISK-02, stockout before arrival (Eq. 31)', () => {
  const stockouts = (risks: EditRisk[]) => risks.filter((r) => r.type === 'RISK-02');

  it('an arrival exactly at the stockout is not a risk, one minute later is', () => {
    expect(stockouts(between(410, 600))).toEqual([]);
    expect(stockouts(between(410, 601))).toEqual([
      expect.objectContaining({ severity: 'high', stationId: 'A', fuelTypeId: 'P95', lateMin: 1 }),
    ]);
  });

  it('is not reported when the optimal plan was already late', () => {
    expect(stockouts(between(601, 615))).toEqual([]);
    expect(stockouts(between(600, 615))).toHaveLength(1);
  });

  it('counts whole minutes when the tank runs dry inside a minute: never 0 min late', () => {
    const p = copy(problem);
    p.stations[0]!.fuels[0]!.hoursToStockout = 600.4 / 60;
    expect(stockouts(between(410, 600, p as RoutingProblem))).toEqual([]);
    expect(stockouts(between(410, 601, p as RoutingProblem))[0]).toMatchObject({ lateMin: 1 });
  });

  it('looks at the delivered fuels only, the first to run out', () => {
    const later = copy(reachedAt(601));
    later.routes[0]!.stops[0]!.quantities = later.routes[0]!.stops[0]!.quantities.filter(
      (q) => q.fuelTypeId === 'DIESEL',
    );
    expect(stockouts(analyseEdit(problem, base, later as RoutingResult))).toEqual([]);
    const p = copy(problem);
    p.stations[0]!.fuels[1]!.hoursToStockout = 9;
    expect(stockouts(between(410, 601, p as RoutingProblem))[0]).toMatchObject({
      fuelTypeId: 'DIESEL',
      lateMin: 61,
    });
  });
});

describe('RISK-03, missed window (Eq. 32)', () => {
  const windows = (risks: EditRisk[]) => risks.filter((r) => r.type === 'RISK-03').length;

  it.each([
    [399, 1],
    [400, 0],
    [620, 0],
    [621, 1],
  ])('reached at %i, window 400 to 620: %i risk', (at, count) => {
    expect(windows(between(410, at))).toBe(count);
  });

  it('gives the arrival and the window, and nothing when the optimal plan already missed it', () => {
    expect(between(410, 621).find((r) => r.type === 'RISK-03')).toMatchObject({
      severity: 'high',
      stationId: 'A',
      arrivalMin: 621,
      openMin: 400,
      closeMin: 620,
    });
    expect(windows(between(621, 700))).toBe(0);
  });
});

describe('RISK-05, 06 and 07, distance, time and cost (Eq. 34)', () => {
  const withTotals = (of: number): RoutingResult => {
    const plan = copy(base);
    Object.assign(plan.totals, { kmHundredths: of, minutes: of });
    plan.cost = { milli: of * 10, cents: of, storedUsd: of / 100, shownUsd: of / 100 };
    return plan as RoutingResult;
  };
  const rises = (from: number, to: number) =>
    analyseEdit(problem, withTotals(from), withTotals(to));

  it.each([
    [9900, null, null], // a decrease
    [10_000, null, null], // 0%
    [10_004, 0, 'low'], // 0.04%, rounded to 0.0: still an increase
    [10_990, 9.9, 'low'],
    [10_994, 9.9, 'low'], // 9.94%
    [10_995, 10, 'medium'], // 9.95%
    [11_000, 10, 'medium'],
    [12_500, 25, 'medium'],
    [12_504, 25, 'medium'], // 25.04%
    [12_510, 25.1, 'high'],
  ])('from 10,000 to %i: %s%%, %s', (to, pct, severity) => {
    const risks = rises(10_000, to);
    if (severity === null) return expect(risks).toEqual([]);
    expect(risks.map((r) => r.type)).toEqual(['RISK-05', 'RISK-06', 'RISK-07']);
    for (const r of risks) expect(r).toMatchObject({ pct, severity, increase: to - 10_000 });
  });

  it('the example of SDD 5.9.6: +4.7% of distance, +4.8% of time and +6.2% of cost, all low', () => {
    const optimal = copy(base);
    const edited = copy(base);
    Object.assign(optimal.totals, { kmHundredths: 61_240, minutes: 1490 });
    Object.assign(edited.totals, { kmHundredths: 64_100, minutes: 1561 });
    optimal.cost = { milli: 388_100, cents: 38_810, storedUsd: 388.1, shownUsd: 388.1 };
    edited.cost = { milli: 412_350, cents: 41_235, storedUsd: 412.35, shownUsd: 412.35 };
    const risks = analyseEdit(problem, optimal as RoutingResult, edited as RoutingResult);
    expect(risks.map((r) => 'pct' in r && [r.type, r.pct, r.severity])).toEqual([
      ['RISK-05', 4.7, 'low'],
      ['RISK-06', 4.8, 'low'],
      ['RISK-07', 6.2, 'low'],
    ]);
  });

  it('raises no cost risk when a cost is unknown (ERR-DATA-03)', () => {
    const edited = { ...withTotals(12_000), cost: null };
    expect(analyseEdit(problem, withTotals(10_000), edited).map((r) => r.type)).toEqual([
      'RISK-05',
      'RISK-06',
    ]);
    const optimal = { ...withTotals(10_000), cost: null };
    expect(analyseEdit(problem, optimal, edited).map((r) => r.type)).toEqual([
      'RISK-05',
      'RISK-06',
    ]);
  });

  it('affects the trips that changed', () => {
    const at = (id: string, x: number, y: number) => ({
      id,
      x,
      y,
      fuels: [{ fuel: 'P95', litres: 1000 }],
    });
    const p = kitProblem(
      oneDepot([at('A', 5, 0), at('B', 9, 0), at('C', 0, 5), at('D', -5, 0)], {
        tankers: ['T1', 'T2', 'T3'].map((id) => ({ id, home: 'W1', sizes: [5000] })),
        drivers: { D1: 'W1', D2: 'W1', D3: 'W1' },
      }),
    );
    const optimal = planOf(p, { T1: [['A', 'B'], []], T2: [['C'], []], T3: [['D'], []] });
    const edited = planOf(p, { T1: [['A'], []], T2: [['C', 'B'], []], T3: [['D'], []] });
    const distance = analyseEdit(p, optimal, edited).find((r) => r.type === 'RISK-05');
    // T3 keeps its trip.
    expect(distance).toMatchObject({
      affected: {
        trips: [
          { tankerId: 'T1', tripNo: 1 },
          { tankerId: 'T2', tripNo: 1 },
        ],
        stations: [],
        segments: [],
      },
    });
  });
});

describe('RISK-01, overload (Eq. 30, BR-21)', () => {
  /** One tanker of these compartments with one delivery of each fuel. */
  const loaded = (sizes: number[], p95: number, diesel: number) => {
    const p = kitProblem(
      oneDepot(
        [
          { id: 'A', x: 5, y: 0, fuels: [{ fuel: 'P95', litres: p95 }] },
          { id: 'B', x: 9, y: 0, fuels: [{ fuel: 'DIESEL', litres: diesel }] },
        ],
        { tankers: [{ id: 'T1', home: 'W1', sizes }] },
      ),
    );
    const plan = planOf(p, { T1: [['A', 'B'], []] });
    return analyseEdit(p, plan, plan).filter((r) => r.type === 'RISK-01');
  };

  it('a load equal to the capacity is not a risk; 1 L more is, and blocks with 1 L to remove', () => {
    expect(loaded([6000, 6000], 6000, 6000)).toEqual([]);
    expect(loaded([6000, 6000], 6000, 6001)).toEqual([
      expect.objectContaining({
        severity: 'high',
        trip: { tankerId: 'T1', tripNo: 1 },
        over: 'capacity',
        loadL: 12_001,
        capacityL: 12_000,
        excess: [['DIESEL', 1]],
        affected: {
          trips: [{ tankerId: 'T1', tripNo: 1 }],
          stations: ['A', 'B'],
          segments: [],
        },
      }),
    ]);
  });

  it('a load that fits in total but not in the compartments names the fuel to reduce, never 0 L', () => {
    expect(loaded([6000, 6000], 7000, 5000)).toEqual([
      expect.objectContaining({ over: 'compartments', loadL: 12_000, excess: [['P95', 1000]] }),
    ]);
  });

  it('two fuels in one compartment: the smaller load must go', () => {
    expect(loaded([20_000], 9000, 4000)).toEqual([
      expect.objectContaining({ over: 'compartments', excess: [['DIESEL', 4000]] }),
    ]);
  });
});

it('the same plan has no risk (FR-66), and risks come trips first, then stops, then totals', () => {
  expect(analyseEdit(problem, base, base)).toEqual([]);
  const edited = copy(reachedAt(700));
  (edited.routes[0] as Writable<PlannedRoute>).stops[0]!.quantities[0]!.litres = 40_000;
  edited.totals.minutes += 1;
  const risks = analyseEdit(problem, base, edited as RoutingResult);
  expect(risks.map((r) => r.type)).toEqual(['RISK-01', 'RISK-02', 'RISK-03', 'RISK-04', 'RISK-06']);
});
