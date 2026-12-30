// Routing problems from the seeded sample data (SDD 8.2), for TC-AI-03 and the routing evaluation (P6-T3, P6-T4).
// Each scenario's tanks are forecast once by fc-stat-1.0.0 (or fc-auto-1.0.0, when asked) at 02 Nov 2026 and scored by ALG-03; the delivery
// day is 03 Nov 2026 = day 1 of the forecast, so a stockout time is hours × 60 from the day's 00:00
// (point f). A variant changes levels, stock, availability and windows with its own seeded stream, then
// scores again: the forecasts do not depend on those inputs.
import { type Rng, rngFor } from '@venzini/sample-data';
import {
  applyScenario,
  buildDataset,
  type Dataset,
  type Scenario,
} from '@venzini/sample-data/dataset';
import { Alg05CostCalculator } from '../../src/cost/engine/cost-calculator';
import {
  autoForecast,
  ChoosingForecastEngine,
} from '../../src/forecast/engine/auto/choosing-engine';
import type { ForecastInput } from '../../src/forecast/engine/forecast-engine';
import type { MlModel } from '../../src/forecast/engine/ml/ml-model';
import { statisticalForecast } from '../../src/forecast/engine/stat/statistical-engine';
import { loadModel } from '../../src/forecast/model/load-model';
import { Alg03RiskScorer } from '../../src/risk/engine/alg03-risk-scorer';
import type { StationRiskInput } from '../../src/risk/engine/risk-scorer';
import { InsertionLocalSearchPlanner } from '../../src/routing/engine/insertion-local-search-planner';
import { HardRulePlanValidator } from '../../src/routing/engine/validator/plan-validator';
import type { Violation } from '../../src/routing/engine/validator/violation';
import type { RoutingProblem, RoutingStation } from '../../src/routing/engine/routing-types';
import { inputFor, loadSampleData } from '../backtest/forecast-backtest';
import { productionInput } from './production-input';
import { compareKeys, keysOf } from './result-objective';

const DELIVERY_DAY = '2026-11-03';
const key = (a: string, b: string) => `${a}|${b}`;
const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

interface Tank {
  stationId: string;
  fuelTypeId: string;
  levelL: number;
  capacityL: number;
  safetyStockL: number;
  forecastL: number[];
}

/** The inputs a variant may change, before scoring. */
export interface RawInstance {
  tanks: Tank[];
  windows: Map<string, [number, number]>;
  stock: { warehouseId: string; fuelTypeId: string; stockL: number }[];
  tankers: RoutingProblem['tankers'][number][];
  drivers: RoutingProblem['drivers'][number][];
  matrix: RoutingProblem['matrix'];
  params: RoutingProblem['params'];
  /** Distance from each station's closest warehouse (Eq. 16, key 5). */
  distanceKm: Map<string, number | null>;
}

const base = buildDataset().dataset;
let loaded: MlModel | undefined;
const model = () => (loaded ??= loadModel());

/** The demo day's latest resource version. */
function dayVersion(d: Dataset): string {
  return [...d.resource_version]
    .filter((v) => v.delivery_day === DELIVERY_DAY)
    .sort((a, b) => b.version_no - a.version_no)[0]!.resource_version_id;
}

function matrixOf(d: Dataset): RoutingProblem['matrix'] {
  const points = [
    ...d.warehouse.map((w) => w.warehouse_id),
    ...d.station.filter((s) => s.status === 'active').map((s) => s.station_id),
  ].filter((p) => p.startsWith('WH') || d.distance_entry.some((e) => e.from_point_id === p));
  const km = new Map(d.distance_entry.map((e) => [key(e.from_point_id, e.to_point_id), e]));
  const cell = (a: string, b: string, f: 'km' | 'minutes') => {
    if (a === b) return 0;
    const e = km.get(key(a, b))!;
    return f === 'km' ? Math.round(e.km * 100) : e.minutes;
  };
  return {
    points,
    kmHundredths: points.map((a) => points.map((b) => cell(a, b, 'km'))),
    minutes: points.map((a) => points.map((b) => cell(a, b, 'minutes'))),
  };
}

/** The litres of one tank by the formula or, as the API plans since P9-T5, by the engine that chooses. */
function litresBy(engine: 'formula' | 'auto', input: ForecastInput): number[] {
  const { result } =
    engine === 'formula' ? statisticalForecast(input) : autoForecast(input, model());
  return result.daily.map((x) => x.litres);
}

/**
 * A scenario's raw instance: the resources of the demo day and the forecasts, by fc-stat-1.0.0 unless `engine`
 * says otherwise: the numbers of the routing evaluation were measured with it.
 */
export function rawInstance(
  scenario: Scenario,
  engine: 'formula' | 'auto' = 'formula',
): RawInstance {
  const d = applyScenario(base, scenario);
  const data = loadSampleData(d);
  const rv = dayVersion(d);
  const inputOf = (station: string, fuel: string) =>
    engine === 'formula'
      ? inputFor(data, station, fuel, data.referenceDate)
      : productionInput(
          data,
          station,
          fuel,
          data.referenceDate,
          new ChoosingForecastEngine(model()),
        );
  const tanks: Tank[] = [];
  for (const t of d.tank) {
    const station = d.station.find((s) => s.station_id === t.station_id)!;
    if (station.status !== 'active' || t.current_level_l === null) continue;
    const input = inputOf(t.station_id, t.fuel_type_id);
    if (!input) continue;
    tanks.push({
      stationId: t.station_id,
      fuelTypeId: t.fuel_type_id,
      levelL: t.current_level_l,
      capacityL: t.capacity_l,
      safetyStockL: t.safety_stock_l,
      forecastL: litresBy(engine, input),
    });
  }
  const matrix = matrixOf(d);
  const param = (k: string) => d.parameter.find((p) => p.key === k)!.value;
  const entry = new Map(d.distance_entry.map((e) => [key(e.from_point_id, e.to_point_id), e.km]));
  return {
    tanks,
    windows: new Map(
      d.station.map((s) => [s.station_id, [toMin(s.window_open), toMin(s.window_close)]]),
    ),
    stock: d.warehouse_stock
      .filter((s) => s.resource_version_id === rv)
      .map((s) => ({ warehouseId: s.warehouse_id, fuelTypeId: s.fuel_type_id, stockL: s.stock_l })),
    tankers: d.tanker
      .filter((t) => t.status === 'active')
      .filter((t) =>
        d.tanker_availability.some(
          (a) => a.resource_version_id === rv && a.tanker_id === t.tanker_id && a.available,
        ),
      )
      .map((t) => ({
        tankerId: t.tanker_id,
        homeWarehouseId: t.home_warehouse_id,
        consumptionLPerKm: t.consumption_l_per_km,
        compartments: d.tanker_compartment
          .filter((c) => c.tanker_id === t.tanker_id)
          .map((c) => ({ position: c.position, sizeL: c.size_l })),
      })),
    drivers: d.driver
      .filter((x) => x.status === 'active')
      .filter((x) =>
        d.driver_availability.some(
          (a) => a.resource_version_id === rv && a.driver_id === x.driver_id && a.available,
        ),
      )
      .map((x) => ({ driverId: x.driver_id, homeWarehouseId: x.home_warehouse_id })),
    matrix,
    params: {
      unloadingBaseMin: param('unloading_base_min'),
      unloadingMinPer1000L: param('unloading_min_per_1000l'),
      fuelPriceUsdPerL: param('fuel_price_usd_per_l'),
    },
    distanceKm: new Map(
      d.station.map((s) => [
        s.station_id,
        entry.get(key(s.serving_warehouse_id ?? '', s.station_id)) ?? null,
      ]),
    ),
  };
}

/** ALG-03 on the raw tanks, then the routing problem of the ranked stations. */
export function problemOf(raw: RawInstance): RoutingProblem {
  const stations = [...new Set(raw.tanks.map((t) => t.stationId))];
  const inputs: StationRiskInput[] = stations.map((stationId) => ({
    stationId,
    distanceKm: raw.distanceKm.get(stationId) ?? null,
    carriedOver: false,
    tanks: raw.tanks.filter((t) => t.stationId === stationId),
  }));
  const risk = new Alg03RiskScorer().score(inputs);
  const routingStations = risk.ranking.map((p): RoutingStation => {
    const [open, close] = raw.windows.get(p.stationId)!;
    return {
      stationId: p.stationId,
      rank: p.rank,
      riskLevel: p.riskLevel,
      hoursToStockout: p.hoursToStockout,
      stockoutMin: p.hoursToStockout === null ? null : p.hoursToStockout * 60,
      windowOpenMin: open,
      windowCloseMin: close,
      fuels: risk.tanks
        .filter((t) => t.stationId === p.stationId && t.refillL > 0)
        .map((t) => {
          const tank = raw.tanks.find(
            (x) => x.stationId === t.stationId && x.fuelTypeId === t.fuelTypeId,
          )!;
          return {
            fuelTypeId: t.fuelTypeId,
            requestedL: t.refillL,
            hoursToStockout: t.hoursToStockout,
            riskLevel: t.riskLevel,
            levelL: tank.levelL,
            capacityL: tank.capacityL,
            safetyStockL: tank.safetyStockL,
            forecastL: tank.forecastL,
          };
        }),
    };
  });
  const warehouses = [...new Set(raw.stock.map((s) => s.warehouseId))].map((warehouseId) => ({
    warehouseId,
    stock: raw.stock.filter((s) => s.warehouseId === warehouseId),
  }));
  return {
    stations: routingStations,
    warehouses,
    tankers: raw.tankers,
    drivers: raw.drivers,
    matrix: raw.matrix,
    params: raw.params,
  };
}

/**
 * A variant of a scenario (TC-AI-03): levels between 10% and 100% of what they are, stock between 0% and
 * 120%, each tanker and driver unavailable with probability 0.2, and a third of the stations with a random
 * 2- to 5-hour window between 06:00 and 20:00.
 */
export function variantOf(raw: RawInstance, rng: Rng): RawInstance {
  return {
    ...raw,
    tanks: raw.tanks.map((t) => ({ ...t, levelL: Math.round(t.levelL * rng.uniform(0.1, 1)) })),
    stock: raw.stock.map((s) => ({ ...s, stockL: Math.round(s.stockL * rng.uniform(0, 1.2)) })),
    tankers: raw.tankers.filter(() => !rng.chance(0.2)),
    drivers: raw.drivers.filter(() => !rng.chance(0.2)),
    windows: new Map(
      [...raw.windows].map(([id, w]) => {
        if (!rng.chance(1 / 3)) return [id, w];
        const open = rng.int(6 * 60, 15 * 60);
        return [id, [open, Math.min(20 * 60, open + rng.int(120, 300))]];
      }),
    ),
  };
}

/** TC-AI-03 scenarios (SC-01 to SC-04; SC-03 as SC-03c, the variant that gives a plan) and plan count. */
export const SCENARIOS: Scenario[] = ['SC-01', 'SC-02', 'SC-03c', 'SC-04'];
export const PLANS = 100;

export interface Tc03Summary {
  plans: number;
  stoppedByPreflight: number;
  /** Of the construction alone and of the final plans together. */
  violations: Violation[];
  constructionServed: number;
  served: number;
  unservedStations: number;
  unservedFuels: number;
  constructionStockouts: number;
  stockouts: number;
  /** Equation 23 of the final plan against the construction alone: worse must stay 0. */
  worse: number;
  better: number;
  /** The key that decided each better plan. */
  fewerStockouts: number;
  lessPriorityLeft: number;
  cheaper: number;
  maxEvaluations: number;
}

/** Generated case i of TC-AI-03: the scenarios in turn, each with its own seeded changes. */
function tcAi03Problem(raws: Map<Scenario, RawInstance>, i: number): RoutingProblem {
  const scenario = SCENARIOS[i % SCENARIOS.length]!;
  return problemOf(variantOf(raws.get(scenario)!, rngFor('tc-ai-03', scenario, i)));
}

/** The problems of the 100 plans of runTcAi03: those that ERR-PLAN-01 does not stop. */
export function tcAi03Problems(raws: Map<Scenario, RawInstance>): RoutingProblem[] {
  const planner = new InsertionLocalSearchPlanner(new Alg05CostCalculator());
  const problems: RoutingProblem[] = [];
  for (let i = 0; problems.length < PLANS; i++) {
    const problem = tcAi03Problem(raws, i);
    if (planner.solve(problem, { maxEvals: 0 }).kind === 'plan') problems.push(problem);
  }
  return problems;
}

/** 100 plans, a quarter per scenario, each from its own seeded variant: construction alone, then with the search. */
export function runTcAi03(raws: Map<Scenario, RawInstance>): Tc03Summary {
  const s: Tc03Summary = {
    plans: 0,
    stoppedByPreflight: 0,
    violations: [],
    constructionServed: 0,
    served: 0,
    unservedStations: 0,
    unservedFuels: 0,
    constructionStockouts: 0,
    stockouts: 0,
    worse: 0,
    better: 0,
    fewerStockouts: 0,
    lessPriorityLeft: 0,
    cheaper: 0,
    maxEvaluations: 0,
  };
  const planner = new InsertionLocalSearchPlanner(new Alg05CostCalculator());
  const validator = new HardRulePlanValidator();
  for (let i = 0; s.plans < PLANS; i++) {
    const scenario = SCENARIOS[i % SCENARIOS.length]!;
    const problem = tcAi03Problem(raws, i);
    const outcome = planner.solve(problem);
    const construction = planner.solve(problem, { maxEvals: 0 });
    if (outcome.kind === 'missing' || construction.kind === 'missing') {
      s.stoppedByPreflight++;
      continue;
    }
    s.plans++;
    const r = outcome.result;
    for (const [label, plan] of [
      ['search', r],
      ['construction', construction.result],
    ] as const)
      s.violations.push(
        ...validator
          .check(problem, plan)
          .map((v) => ({ ...v, detail: `${scenario} #${i} (${label}): ${v.detail}` })),
      );
    const before = keysOf(problem, construction.result);
    const after = keysOf(problem, r);
    const change = compareKeys(after, before);
    if (change > 0) s.worse++;
    if (change < 0) {
      s.better++;
      if (after.stockouts < before.stockouts) s.fewerStockouts++;
      else if (after.priorityLeft < before.priorityLeft) s.lessPriorityLeft++;
      else s.cheaper++;
    }
    s.constructionStockouts += before.stockouts;
    s.stockouts += after.stockouts;
    s.maxEvaluations = Math.max(s.maxEvaluations, r.stats.evaluations);
    const servedIds = new Set(r.routes.flatMap((x) => x.stops.map((st) => st.stationId)));
    s.served += servedIds.size;
    s.constructionServed += construction.result.routes.reduce((n, x) => n + x.stops.length, 0);
    s.unservedStations += new Set(
      r.unserved.map((u) => u.stationId).filter((id) => !servedIds.has(id)),
    ).size;
    s.unservedFuels += r.unserved.length;
  }
  return s;
}
