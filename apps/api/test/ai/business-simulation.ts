// TC-AI-05 (SRS 3, 16.3; BG-01 to BG-03): 28 days of the sample network with Venzini's plans or a
// baseline's. The method, written before the first run, is in docs/ai-evaluation.md.
import type { Station } from '@venzini/contracts';
import { rngFor } from '@venzini/sample-data';
import { buildDataset, HOLDOUT_START } from '@venzini/sample-data/dataset';
import type { SalesDay } from '../../src/data/data.types';
import { addDays, minutesOf } from '../../src/data/dates';
import type { DeliveryDay, ForecastEngine } from '../../src/forecast/engine/forecast-engine';
import type { TankForecast } from '../../src/forecast/forecast.service';
import type { ResourceVersionRecord } from '../../src/resources/resource.repository';
import { Alg03RiskScorer } from '../../src/risk/engine/alg03-risk-scorer';
import { tankKey } from '../../src/risk/network-view';
import type { RoutingProblem, RoutingResult } from '../../src/routing/engine/routing-types';
import { HardRulePlanValidator } from '../../src/routing/engine/validator/plan-validator';
import type { ViolationRule } from '../../src/routing/engine/validator/violation';
import { createPlanner } from '../../src/routing/plan-engine';
import { type PlanningInputs, planningProblem } from '../../src/routing/planning-problem';
import { loadSampleData } from '../backtest/forecast-backtest';
import { type BaselineKind, baselinePlan } from './business-baseline';
import {
  arrivalsOf,
  DAY_MIN,
  simulateDay,
  type SimTank,
  startTotals,
  type TankTotals,
} from './business-tanks';
import { boundEngine } from './forecast-evaluation';
import { productionInput } from './production-input';

export type PolicyName = 'Venzini' | 'Baseline A' | 'Baseline B';
export type StartName = 'spread' | 'low';
export const POLICIES: PolicyName[] = ['Venzini', 'Baseline A', 'Baseline B'];

const EVENING_BEFORE = addDays(HOLDOUT_START, -1);
export const DAYS = Array.from({ length: 28 }, (_, i) => addDays(HOLDOUT_START, i));
const TARGET_DAYS = 28;
/** The first day with a resource version in the seed: also used for the days without one. */
const FIRST_VERSION_DAY = '2026-10-13';
/** The planner's settings of SDD 5.11.2; without a time limit, so a slow computer gives the same plan. */
const SEARCH = { seed: 42, maxEvals: 200_000 };

const { dataset } = buildDataset();
const sample = loadSampleData(dataset);
const scorer = new Alg03RiskScorer();
const validator = new HardRulePlanValidator();
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
const mean = (xs: readonly number[]) => sum(xs) / xs.length;

/** The demand of a day: its record, or the mean of the nearest records around a lost one. 0 before the first. */
function demandOn(sales: readonly SalesDay[], date: string): number {
  const before = sales.findLast((s) => s.date <= date);
  if (!before) return 0;
  if (before.date === date) return before.litres;
  const after = sales.find((s) => s.date > date);
  return Math.round(mean(after ? [before.litres, after.litres] : [before.litres]));
}

/** The average daily sales of the 28 days before the period; null without any. */
function dailyBefore(key: string): number | null {
  const from = addDays(EVENING_BEFORE, 1 - TARGET_DAYS);
  const days = (sample.sales.get(key) ?? []).filter(
    (s) => s.date >= from && s.date <= EVENING_BEFORE,
  );
  return days.length > 0 ? mean(days.map((d) => d.litres)) : null;
}

type TankRow = (typeof dataset.tank)[number];
const keyOf = (t: TankRow) => tankKey(t.station_id, t.fuel_type_id);

function targetOf(t: TankRow): number {
  const daily =
    dailyBefore(keyOf(t)) ??
    mean(
      dataset.tank
        .filter((o) => o.fuel_type_id === t.fuel_type_id && o.capacity_l === t.capacity_l)
        .flatMap((o) => dailyBefore(keyOf(o)) ?? []),
    );
  return Math.round(t.safety_stock_l + 7 * daily);
}

const startOf: Record<StartName, (t: TankRow) => number> = {
  spread: (t) =>
    Math.round(rngFor('tc-ai-05-start', keyOf(t)).uniform(t.safety_stock_l, t.capacity_l)),
  low: (t) => t.current_level_l ?? t.safety_stock_l,
};

/** The tanks of the simulation: the same for every policy. */
export function simTanks(start: StartName): SimTank[] {
  return dataset.tank.map((t) => ({
    key: keyOf(t),
    capacityL: t.capacity_l,
    startL: startOf[start](t),
    targetL: targetOf(t),
    demandL: DAYS.map((d) => demandOn(sample.sales.get(keyOf(t)) ?? [], d)),
  }));
}

/** The seed's resource version of a day (FR-12), or that of 13 Oct. */
function versionOf(day: string): ResourceVersionRecord {
  const latest = (d: string) =>
    dataset.resource_version
      .filter((v) => v.delivery_day === d)
      .sort((a, b) => b.version_no - a.version_no)[0];
  const v = latest(day) ?? latest(FIRST_VERSION_DAY)!;
  const ofVersion = <T extends { resource_version_id: string }>(rows: readonly T[]) =>
    rows.filter((r) => r.resource_version_id === v.resource_version_id);
  return {
    ...v,
    saved_by: { id: v.saved_by, full_name: '' },
    tankers: ofVersion(dataset.tanker_availability),
    drivers: ofVersion(dataset.driver_availability),
    stock: ofVersion(dataset.warehouse_stock).map((s) => ({ ...s, fuel_display_order: 0 })),
  };
}

const parameter = (key: string) => dataset.parameter.find((p) => p.key === key)!.value;

/** What PlanningInputRepository.read gives for `day` in the evening before, with the levels of the simulation. */
function planningInputs(
  day: string,
  levels: ReadonlyMap<string, number>,
  carriedOver: ReadonlySet<string>,
): PlanningInputs {
  return {
    day,
    firstDay: day,
    stations: dataset.station
      .map((s): Station => ({
        ...s,
        tanks: dataset.tank
          .filter((t) => t.station_id === s.station_id)
          .map((t) => ({ ...t, current_level_l: levels.get(keyOf(t))! })),
      }))
      .sort((a, b) => a.station_id.localeCompare(b.station_id)),
    warehouses: dataset.warehouse,
    tankers: dataset.tanker.map((t) => ({
      ...t,
      compartments: dataset.tanker_compartment
        .filter((c) => c.tanker_id === t.tanker_id)
        .sort((a, b) => a.position - b.position)
        .map((c) => c.size_l),
    })),
    drivers: dataset.driver,
    fuels: dataset.fuel_type,
    params: {
      unloadingBaseMin: parameter('unloading_base_min'),
      unloadingMinPer1000L: parameter('unloading_min_per_1000l'),
      fuelPriceUsdPerL: parameter('fuel_price_usd_per_l'),
    },
    distances: dataset.distance_entry,
    resources: versionOf(day),
    current: null,
    carriedOver,
  };
}

/** What is known in the evening: the levels in whole litres, the litres sold and the deliveries so far. */
export interface Evening {
  /** The last day known: the day before the delivery day. */
  ref: string;
  levels: ReadonlyMap<string, number>;
  sales: ReadonlyMap<string, readonly SalesDay[]>;
  deliveries: ReadonlyMap<string, readonly DeliveryDay[]>;
}

/** The forecasts as the API makes them: the production input, from what is known this evening only. */
export async function forecastsOf(
  engine: ForecastEngine,
  evening: Evening,
): Promise<TankForecast[]> {
  const known = {
    ...sample,
    sales: new Map([...evening.sales].map(([k, v]) => [k, [...v]])),
    deliveries: new Map([...evening.deliveries].map(([k, v]) => [k, [...v]])),
  };
  return Promise.all(
    dataset.tank.map(async (t): Promise<TankForecast> => {
      const input = productionInput(known, t.station_id, t.fuel_type_id, evening.ref, engine)!;
      const { daily, overallConfidence, baseline } = await engine.forecast(input);
      return {
        stationId: t.station_id,
        fuelTypeId: t.fuel_type_id,
        forecastL: daily.map((d) => d.litres),
        forecastId: '',
        confidence: overallConfidence,
        baseline,
      };
    }),
  );
}

/** One evening's plan, and the stations that needed a delivery. */
interface Planned {
  asked: readonly string[];
  result: RoutingResult;
}

type Policy = (day: string, evening: Evening) => Promise<Planned>;

/** The rules a baseline must keep; the others ask for a forecast or for Venzini's own ranking. */
const BASELINE_RULES = new Set<ViolationRule>([
  'BR-04',
  'BR-06',
  'BR-07',
  'BR-08',
  'BR-18',
  'BR-23',
  'BR-24',
  'BR-25',
  'BR-31',
  'FR-35',
  'FR-78',
  'AC-16',
  'QTY',
]);

function checked(
  problem: RoutingProblem,
  result: RoutingResult,
  rules?: ReadonlySet<ViolationRule>,
): RoutingResult {
  const broken = validator.check(problem, result).filter((v) => !rules || rules.has(v.rule));
  if (broken.length > 0) throw new Error(`Broken rules: ${JSON.stringify(broken)}`);
  return result;
}

const NO_PLAN: RoutingResult = {
  routes: [],
  unserved: [],
  fallbacks: [],
  unpairedTankers: [],
  totals: { kmHundredths: 0, minutes: 0, litres: 0 },
  cost: null,
  costFlag: null,
  stats: { evaluations: 0, timeLimited: false },
};

/** Venzini: forecast, risk, plan and check with the production code; every plan is approved as it is. */
function venzini(): Policy {
  const engine = boundEngine();
  let carriedOver: ReadonlySet<string> = new Set();
  return async (day, evening) => {
    const inputs = planningInputs(day, evening.levels, carriedOver);
    const forecasts = await forecastsOf(engine, evening);
    const { problem } = planningProblem(inputs, inputs.resources!, forecasts, scorer);
    const outcome = createPlanner().solve(problem, SEARCH);
    const result = outcome.kind === 'plan' ? checked(problem, outcome.result) : NO_PLAN;
    const visited = new Set(result.routes.flatMap((r) => r.stops.map((s) => s.stationId)));
    carriedOver = new Set(result.unserved.map((u) => u.stationId).filter((s) => !visited.has(s)));
    return { asked: problem.stations.map((s) => s.stationId), result };
  };
}

function baseline(kind: BaselineKind): Policy {
  return (day, evening) => {
    const inputs = planningInputs(day, evening.levels, new Set());
    // Without forecasts nothing is ranked: only the day's resources, as Venzini gets them.
    const { problem: resources } = planningProblem(inputs, inputs.resources!, [], scorer);
    const stations = inputs.stations.map((s) => ({
      stationId: s.station_id,
      windowOpenMin: minutesOf(s.window_open),
      windowCloseMin: minutesOf(s.window_close),
      tanks: s.tanks.map((t) => ({
        fuelTypeId: t.fuel_type_id,
        levelL: t.current_level_l!,
        capacityL: t.capacity_l,
        safetyStockL: t.safety_stock_l,
      })),
    }));
    const { problem, result } = baselinePlan(kind, stations, resources);
    return Promise.resolve({
      asked: problem.stations.map((s) => s.stationId),
      result: checked(problem, result, BASELINE_RULES),
    });
  };
}

const policyOf: Record<PolicyName, () => Policy> = {
  Venzini: venzini,
  'Baseline A': () => baseline('A'),
  'Baseline B': () => baseline('B'),
};

export interface Simulation {
  tanks: readonly SimTank[];
  totals: ReadonlyMap<string, TankTotals>;
  plans: readonly RoutingResult[];
  /** Stations that needed a delivery and got none that day, added up over the days. */
  notServed: number;
}

/** The records of a tank up to the evening before the period. */
const historyOf = (key: string) =>
  (sample.sales.get(key) ?? []).filter((s) => s.date <= EVENING_BEFORE);

/** `tanks` for a test with another demand; `days` for a shorter run. */
export async function simulate(
  name: PolicyName,
  tanks: readonly SimTank[],
  days: readonly string[] = DAYS,
): Promise<Simulation> {
  const policy = policyOf[name]();
  const totals = new Map(tanks.map((t) => [t.key, startTotals(t)]));
  const sales = new Map(tanks.map((t) => [t.key, historyOf(t.key)]));
  const deliveries = new Map(tanks.map((t) => [t.key, [] as DeliveryDay[]]));
  const plans: RoutingResult[] = [];
  let notServed = 0;
  for (const [i, day] of days.entries()) {
    const levels = new Map([...totals].map(([k, t]) => [k, Math.floor(t.level / DAY_MIN)]));
    const { asked, result: plan } = await policy(day, {
      ref: addDays(day, -1),
      levels,
      sales,
      deliveries,
    });
    plans.push(plan);
    const visited = new Set(plan.routes.flatMap((r) => r.stops.map((s) => s.stationId)));
    notServed += asked.filter((s) => !visited.has(s)).length;
    const arrivals = arrivalsOf(plan);
    for (const tank of tanks) {
      const arriving = arrivals.get(tank.key) ?? new Map<number, number>();
      const litres = simulateDay(tank, totals.get(tank.key)!, i, arriving);
      // A lost record of the sample data stays lost: the forecast sees no sale that day.
      if (sample.salesByDay.get(tank.key)?.has(day))
        sales.get(tank.key)!.push({ date: day, litres });
      if (arriving.size > 0)
        deliveries.get(tank.key)!.push({ date: day, litres: sum([...arriving.values()]) });
    }
  }
  return { tanks, totals, plans, notServed };
}

const servingWarehouse = new Map(
  dataset.station.map((s) => [s.station_id, s.serving_warehouse_id]),
);

/** The middle value; with an even number, the mean of the two in the middle. */
export function median(xs: readonly number[]): number {
  const sorted = [...xs].sort((a, b) => a - b);
  const half = sorted.length / 2;
  return mean(sorted.slice(Math.ceil(half) - 1, Math.floor(half) + 1));
}

/** The measures of BG-01 to BG-03 over the period, all tanks together, and the counts that explain them. */
export function measures({ tanks, totals, plans, notServed }: Simulation) {
  const all = [...totals.values()];
  const total = (f: (t: TankTotals) => number) => sum(all.map(f));
  const minutes = plans.length * DAY_MIN;
  const routes = plans.flatMap((p) => p.routes);
  const stops = routes.flatMap((r) =>
    r.stops.map((s) => ({
      litres: sum(s.quantities.map((q) => q.litres)),
      away: servingWarehouse.get(s.stationId) !== r.warehouseId,
    })),
  );
  const km = sum(routes.map((r) => r.kmHundredths)) / 100;
  const costUsd = sum(routes.map((r) => r.cost!.milli)) / 1000;
  const deliveredL = total((t) => t.deliveredL);
  return {
    timesEmpty: total((t) => t.timesEmpty),
    hoursEmpty: total((t) => t.emptyMin) / 60,
    lostL: total((t) => t.lost) / DAY_MIN,
    aboveL: total((t) => t.aboveSum) / DAY_MIN / minutes,
    averageStockL: total((t) => t.levelSum) / DAY_MIN / minutes,
    km,
    trips: routes.length,
    stops: stops.length,
    costUsd,
    deliveredL,
    kmPer1000L: (km / deliveredL) * 1000,
    costPer1000L: (costUsd / deliveredL) * 1000,
    startL: sum(tanks.map((t) => t.startL)),
    endL: total((t) => t.level) / DAY_MIN,
    demandL: sum(tanks.map((t) => sum(t.demandL.slice(0, plans.length)))),
    notServed,
    searchesStopped: plans.filter(
      (p) => p.stats.timeLimited || p.stats.evaluations >= SEARCH.maxEvals,
    ).length,
    litresPerStop: deliveredL / stops.length,
    medianStopL: median(stops.map((s) => s.litres)),
    stopsAway: stops.filter((s) => s.away).length,
  };
}
