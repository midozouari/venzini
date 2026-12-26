// P6-T5 the rows of a new plan and the PlanView of a stored one (white box, no database): the engine's result
// → planRows → toPlanView, the shown costs (AC-16), the notes and resources_changed.
import { PlanNotes, PlanView } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { Alg05CostCalculator } from '../cost/engine/cost-calculator';
import type { TankForecast } from '../forecast/forecast.service';
import { Alg03RiskScorer } from '../risk/engine/alg03-risk-scorer';
import { inputsOf, station, tankForecasts } from '../testing/planning-kit';
import type { RoutingResult } from './engine/routing-types';
import { InsertionLocalSearchPlanner } from './engine/insertion-local-search-planner';
import { planRows } from './plan-rows';
import {
  type PlanSums,
  type StoredPlan,
  type StoredRoute,
  toPlanView,
  type ViewContext,
} from './plan-view';
import { type PlanningInputs, planningProblem } from './planning-problem';

const cost = new Alg05CostCalculator();

function make(inputs: PlanningInputs, forecasts: TankForecast[] = tankForecasts(inputs)) {
  const planning = planningProblem(inputs, inputs.resources!, forecasts, new Alg03RiskScorer());
  const outcome = new InsertionLocalSearchPlanner(cost).solve(planning.problem);
  if (outcome.kind !== 'plan') throw new Error('no plan');
  const rows = (result: RoutingResult) => planRows(inputs, planning, forecasts, result);
  return { result: outcome.result, rows, plan: rows(outcome.result) };
}

const inputs = inputsOf({
  stations: [
    station('A', { P95: 1000, DIESEL: 15_000 }),
    station('B', { P95: 5000 }),
    station('C', { P95: null }),
  ],
});
const made = make(inputs);

/** The rows as the database gives them back. */
function stored(over: Partial<StoredPlan> = {}): StoredPlan {
  return {
    ...made.plan,
    plan_id: 'PL-1',
    delivery_day: '2026-11-03',
    kind: 'optimal',
    parent_plan_id: null,
    status: 'draft',
    version: 1,
    resource_version_id: 'RV-1',
    is_current: true,
    risks: [],
    routes: made.plan.routes.map((r, i) => ({
      ...r,
      route_id: `R-${i}`,
      driver_name: 'Test Driver',
      home_warehouse_id: 'W1',
      compartment_sizes: new Map([1, 2, 3].map((p) => [p, 10_000])),
      stops: r.stops.map((s, j) => ({
        ...s,
        stop_id: `S-${i}${j}`,
        station_name: `Station ${s.station_id}`,
      })),
    })),
    ...over,
  };
}
const context: ViewContext = {
  optimal: null,
  compareCosts: (optimal, edited) => cost.compare(optimal, edited),
  fuelNames: new Map(inputs.fuels.map((f) => [f.fuel_type_id, f.name])),
  latestResourceVersionId: 'RV-1',
};
const view = (over: Partial<StoredPlan> = {}, c = context) =>
  PlanView.parse(toPlanView(stored(over), c));

describe('planRows: the engine result as rows', () => {
  it('gives times in Tunis time, legs, waits and km with 2 decimals', () => {
    const route = made.result.routes[0]!;
    const row = made.plan.routes[0]!;
    const midnight = Date.parse('2026-11-02T23:00:00Z'); // 03 Nov 00:00 in Tunis
    expect(row.est_departure.getTime()).toBe(midnight + route.departureMin * 60_000);
    expect(row.est_return.getTime()).toBe(midnight + route.returnMin * 60_000);
    expect(row.km).toBe(route.kmHundredths / 100);
    expect(row.segments.map((s) => s.km)).toEqual(route.segments.map((s) => s.kmHundredths / 100));
    expect(row.stops.map((s) => s.wait_min)).toEqual(route.stops.map((s) => s.waitMin));
  });

  it('gives each stop its rank, risk, hours rounded down and reason', () => {
    const stop = made.plan.routes.flatMap((r) => r.stops).find((s) => s.station_id === 'A')!;
    expect(stop).toMatchObject({
      priority_rank: 1,
      risk_level: 'high',
      hours_to_stockout: 10,
      reason: 'A is high risk: current Petrol 95 stock covers 10 hours of forecast demand.',
      uncertain: false,
    });
    expect(stop.quantities.map((q) => q.fuel_type_id)).toEqual(['P95', 'DIESEL']);
  });

  it('marks a stop uncertain below 70% and notes a forecast from similar stations (BR-27, FR-83)', () => {
    const forecasts = (confidence: number) =>
      tankForecasts(inputs).map((f): TankForecast =>
        f.stationId === 'B' && f.forecastL ? { ...f, confidence, baseline: 'similar_stations' } : f,
      );
    const uncertain = (confidence: number) =>
      make(inputs, forecasts(confidence))
        .plan.routes.flatMap((r) => r.stops)
        .filter((s) => s.uncertain)
        .map((s) => s.station_id);
    expect(uncertain(69)).toEqual(['B']);
    expect(uncertain(70)).toEqual([]);
    expect(make(inputs, forecasts(60)).plan.notes.fallback_forecast).toEqual([
      { station_id: 'B', fuel_type_id: 'P95', confidence: 60 },
    ]);
  });

  it('writes notes that the strict schema accepts, and what the engine reported', () => {
    expect(PlanNotes.parse(made.plan.notes)).toEqual(made.plan.notes);
    const { notes } = made.rows({
      ...made.result,
      fallbacks: [
        { stationId: 'A', fuelTypeId: 'P95', warehouseId: 'W2', nearestWarehouseId: 'W1' },
      ],
      unpairedTankers: ['T9'],
    });
    expect(notes.warehouse_fallbacks).toEqual([
      { station_id: 'A', fuel_type_id: 'P95', warehouse_id: 'W2', nearest_warehouse_id: 'W1' },
    ]);
    expect(notes.unpaired_tankers).toEqual(['T9']);
  });

  it('lists an unserved fuel with the risk of its own tank and only the reason part (FR-38)', () => {
    const { plan } = make({
      ...inputs,
      resources: {
        ...inputs.resources!,
        stock: inputs.resources!.stock.map((s) =>
          s.fuel_type_id === 'DIESEL' ? { ...s, stock_l: 0 } : s,
        ),
      },
    });
    expect(plan.unserved).toEqual([
      {
        station_id: 'A',
        fuel_type_id: 'DIESEL',
        risk_level: 'low',
        hours_to_stockout: 150,
        reason: 'no Diesel stock left at W1',
      },
    ]);
  });

  it('notes a partial delivery with both quantities (FR-33)', () => {
    const { plan, result } = make({
      ...inputs,
      resources: {
        ...inputs.resources!,
        stock: inputs.resources!.stock.map((s) => ({ ...s, stock_l: 12_000 })),
      },
    });
    const less = result.routes
      .flatMap((r) => r.stops)
      .flatMap((s) => s.quantities.filter((q) => q.litres < q.requestedL));
    expect(less.length).toBeGreaterThan(0);
    expect(plan.notes.partly_served.map((p) => [p.requested_l, p.delivered_l])).toEqual(
      less.map((q) => [q.requestedL, q.litres]),
    );
  });

  it('leaves the cost empty and names what is missing (ERR-DATA-03)', () => {
    const noPrice = make({ ...inputs, params: { ...inputs.params, fuelPriceUsdPerL: null } });
    expect(noPrice.plan.total_cost_usd).toBeNull();
    expect(noPrice.plan.routes.every((r) => r.cost_usd === null)).toBe(true);
    expect(noPrice.plan.notes.cost_missing).toEqual([{ what: 'fuel_price' }]);
  });
});

describe('toPlanView', () => {
  it('names the station without a level in the words of API-09', () => {
    expect(view().data_unavailable).toEqual([
      { station_id: 'C', code: 'ERR-DATA-01', reason: 'No tank level' },
    ]);
  });

  it('gives the compartments their sizes and the tanker its capacity', () => {
    const { load } = view().routes[0]!;
    expect(load.capacity_l).toBe(30_000);
    expect(load.compartments.map((c) => c.size_l)).toEqual([10_000, 10_000, 10_000]);
    expect(load.compartments.reduce((a, c) => a + c.litres, 0)).toBe(load.assigned_l);
  });

  it('shows the sum of the shown route costs, not the rounded stored total (AC-16)', () => {
    const route = stored().routes[0]!;
    const twice = [1, 2].map((n): StoredRoute => ({
      ...route,
      route_id: `R-${n}`,
      cost_usd: 1.005,
    }));
    const v = view({ routes: twice, total_cost_usd: 2.01 });
    expect(v.routes.map((r) => r.totals.cost_usd)).toEqual([1, 1]);
    expect(v.plan.totals.cost_usd).toBe(2);
  });

  it('has no total cost when one route has none, and a sentence saying why', () => {
    const [route] = stored().routes;
    const v = view({
      routes: [route!, { ...route!, route_id: 'R-9', cost_usd: null }],
      notes: { ...made.plan.notes, cost_missing: [{ what: 'consumption', tanker_id: 'T1' }] },
    });
    expect(v.plan.totals.cost_usd).toBeNull();
    expect(v.cost_note).toBe('Route cost not available: missing consumption of tanker T1.');
  });

  it('shows the stored total of a plan kept only as a summary', () => {
    expect(view({ routes: [], total_cost_usd: 12.345 }).plan.totals.cost_usd).toBe(12.34);
    expect(view({ routes: [], total_cost_usd: null }).plan.totals.cost_usd).toBeNull();
  });

  it.each([
    ['same version', {}, 'RV-1', false],
    ['newer resources', {}, 'RV-2', true],
    ['newer resources, partly decided', { status: 'partly_decided' }, 'RV-2', true],
    ['decided', { status: 'decided' }, 'RV-2', false],
    ['replaced', { is_current: false }, 'RV-2', false],
    ['no resources at all', {}, null, false],
  ] as const)('resources_changed, %s: %s', (_, over, latest, expected) => {
    const v = view(over, { ...context, latestResourceVersionId: latest as string });
    expect(v.plan.resources_changed).toBe(expected);
  });

  it('blocks the approval for a blocking risk only', () => {
    const risk = (blocks_approval: boolean): PlanView['risks'][number] => ({
      risk_id: 'RK-1',
      type: blocks_approval ? 'RISK-01' : 'RISK-04',
      severity: 'high',
      blocks_approval,
      affected: { routes: [], stops: [], segments: [] },
      reason: 'x',
    });
    expect(view({ risks: [risk(false)] }).approval_blocked).toBe(false);
    expect(view({ risks: [risk(true)] }).approval_blocked).toBe(true);
  });
});

describe('the comparison with the optimal plan (FR-43, FR-64, AC-16)', () => {
  const sums = (km: number, minutes: number, costs: (number | null)[]): PlanSums => ({
    total_km: km,
    total_minutes: minutes,
    total_cost_usd: costs.includes(null) ? null : costs.reduce<number>((a, c) => a + c!, 0),
    routes: costs.map((cost_usd) => ({ cost_usd })),
  });
  const compared = (optimal: PlanSums | null, edited: PlanSums) => {
    const [route] = stored().routes;
    const routes = edited.routes.map((r) => ({ ...route!, ...r }));
    return view({ ...edited, routes, kind: 'edited' }, { ...context, optimal }).comparison;
  };

  it('is null without an optimal plan to compare with', () => {
    expect(compared(null, sums(10, 10, [1]))).toBeNull();
  });

  it('compares the shown costs: two routes of $1.005 are $2.00, not $2.01', () => {
    expect(compared(sums(100, 200, [1.005, 1.005]), sums(110, 190, [1.005, 1.5]))).toEqual({
      cost_optimal: 2,
      cost_new: 2.5,
      cost_diff: 0.5,
      cost_diff_pct: 25,
      km_diff_pct: 10,
      minutes_diff_pct: -5,
      why: 'The recommended plan was $0.50 cheaper and 10.0 km shorter.',
    });
  });

  it.each([
    ['cheaper but longer', sums(90, 200, [3])],
    ['shorter but not cheaper', sums(110, 200, [2])],
    ['the same', sums(100, 200, [2])],
  ])('gives no reason when the recommended plan was %s', (_, edited) => {
    expect(compared(sums(100, 200, [2]), edited)!.why).toBeNull();
  });

  it('leaves the cost fields empty when a cost is missing, and compares the rest (ERR-DATA-03)', () => {
    expect(compared(sums(100, 200, [null, 1]), sums(110, 220, [null, 2]))).toEqual({
      cost_optimal: null,
      cost_new: null,
      cost_diff: null,
      cost_diff_pct: null,
      km_diff_pct: 10,
      minutes_diff_pct: 10,
      why: null,
    });
  });
});
