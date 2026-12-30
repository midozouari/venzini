// P5-T2 and P5-T3 backtest of the statistical forecast (ALG-01 and ALG-02) on the sample data: rolling
// weekly blocks, each forecast from the sales up to its reference date only. Not the TC-AI-01 evaluation
// (P5-T7, test/ai/forecast-evaluation.ts), which reuses its input builder and metrics.
// Reads the seed's tables (sales_history, external_factor, station, tank), never the generator's truth.
import { type LocalEvent, type WeatherDay } from '@venzini/contracts';
import { buildDataset } from '@venzini/sample-data/dataset';
import type { CalendarEntry, SalesDay } from '../../src/data/data.types';
import type {
  DeliveryDay,
  ForecastInput,
  SimilarStationSales,
  UncertainReason as EngineReason,
} from '../../src/forecast/engine/forecast-engine';
import { addDays } from '../../src/forecast/engine/stat/days';
import { forecastDemand } from '../../src/forecast/engine/stat/demand';
import type { DemandForecast } from '../../src/forecast/engine/stat/demand.types';
import { FC_STAT_1_0_0, type StatParams } from '../../src/forecast/engine/stat/fc-stat.params';
import {
  withConfidence,
  type StatisticalForecast,
} from '../../src/forecast/engine/stat/statistical-engine';

export type Variant = 'A' | 'B' | 'C' | 'D';
export const VARIANTS: Record<Variant, string> = {
  A: 'same weekday last week',
  B: 'plain SDD formula (holiday 1.10, holidays kept in the baseline)',
  C: 'fc-stat-1.0.0 (estimated holiday factor, holidays left out of the baseline)',
  D: 'C with the season denominator from the months of the baseline days',
};

/** B: the SDD draft as written. */
const PLAIN: StatParams = {
  ...FC_STAT_1_0_0,
  holiday: { ...FC_STAT_1_0_0.holiday, mode: 'fixed', excludeFromBaseline: false },
};
/** D: measured only, never shipped. */
const BASELINE_MONTHS: StatParams = {
  ...FC_STAT_1_0_0,
  season: { ...FC_STAT_1_0_0.season, denominator: 'baseline_days' },
};
const PARAMS: Record<'B' | 'D', StatParams> = { B: PLAIN, D: BASELINE_MONTHS };

export interface SampleData {
  referenceDate: string;
  stations: { id: string; region: string }[];
  fuels: string[];
  capacity: Map<string, number>;
  sales: Map<string, SalesDay[]>;
  salesByDay: Map<string, Map<string, number>>;
  weather: Map<string, { temp_c: number; condition: 'sunny' | 'cloudy' | 'rain' }>;
  events: Map<string, LocalEvent[]>;
  calendar: Map<string, CalendarEntry[]>;
  /** Approved deliveries of decided plans, in date order (as ForecastRepository.deliveries). */
  deliveries: Map<string, DeliveryDay[]>;
}

const key = (a: string, b: string) => `${a}|${b}`;

/** The sample data of the base set, or of a scenario's data set (applyScenario). */
export function loadSampleData(
  dataset: ReturnType<typeof buildDataset>['dataset'] = buildDataset().dataset,
): SampleData {
  const sales = new Map<string, SalesDay[]>();
  for (const r of dataset.sales_history) {
    const k = key(r.station_id, r.fuel_type_id);
    const list = sales.get(k) ?? [];
    list.push({ date: r.sale_date, litres: r.litres_sold });
    sales.set(k, list);
  }
  for (const list of sales.values()) list.sort((a, b) => a.date.localeCompare(b.date));
  const data: SampleData = {
    referenceDate: dataset.sales_history.reduce((m, r) => (r.sale_date > m ? r.sale_date : m), ''),
    stations: dataset.station
      .filter((s) => s.status === 'active')
      .map((s) => ({ id: s.station_id, region: s.region })),
    fuels: [...new Set(dataset.tank.map((t) => t.fuel_type_id))].sort((a, b) => a.localeCompare(b)),
    capacity: new Map(dataset.tank.map((t) => [key(t.station_id, t.fuel_type_id), t.capacity_l])),
    sales,
    salesByDay: new Map([...sales].map(([k, v]) => [k, new Map(v.map((s) => [s.date, s.litres]))])),
    weather: new Map(),
    events: new Map(),
    calendar: new Map(),
    deliveries: deliveriesOf(dataset),
  };
  for (const row of dataset.external_factor) addFactor(data, row);
  return data;
}

/** The final litres of approved stops of decided plans whose trip was not cancelled, by tank and day. */
function deliveriesOf(d: ReturnType<typeof buildDataset>['dataset']): Map<string, DeliveryDay[]> {
  const plans = new Map(d.plan.map((p) => [p.plan_id, p]));
  const cancelled = new Set(
    d.route.filter((r) => r.trip_status === 'cancelled').map((r) => `${r.plan_id}|${r.route_id}`),
  );
  const stops = new Map(d.stop.map((s) => [s.stop_id, s]));
  const days = new Map<string, Map<string, number>>();
  for (const q of d.stop_quantity) {
    const stop = stops.get(q.stop_id)!;
    const plan = plans.get(stop.plan_id)!;
    if (plan.status !== 'decided' || stop.decision_status !== 'approved') continue;
    if (cancelled.has(`${stop.plan_id}|${stop.route_id}`)) continue;
    const k = key(stop.station_id, q.fuel_type_id);
    const list = days.get(k) ?? new Map<string, number>();
    list.set(plan.delivery_day, (list.get(plan.delivery_day) ?? 0) + q.final_l);
    days.set(k, list);
  }
  return new Map(
    [...days].map(([k, list]) => [
      k,
      [...list].sort(([a], [b]) => a.localeCompare(b)).map(([date, litres]) => ({ date, litres })),
    ]),
  );
}

function addFactor(
  data: SampleData,
  row: ReturnType<typeof buildDataset>['dataset']['external_factor'][number],
): void {
  const v = row.value as Record<string, unknown>;
  if (row.kind === 'weather') {
    data.weather.set(key(row.area, row.factor_date), v as { temp_c: number; condition: 'rain' });
    return;
  }
  const map = row.kind === 'event' ? data.events : data.calendar;
  const list = (map.get(row.area) ?? []) as (LocalEvent | CalendarEntry)[];
  list.push(
    row.kind === 'event'
      ? { date: row.factor_date, name: String(v.name), impact_pct: Number(v.impact_pct) }
      : { date: row.factor_date, name: String(v.name), holiday: v.holiday === true },
  );
  map.set(row.area, list as never);
}

const between = <T extends { date: string }>(list: readonly T[], from: string, to: string) =>
  list.filter((x) => x.date >= from && x.date <= to);

/**
 * A ForecastInput built from the sample data for one reference date: only the sales up to `ref`, over the
 * `historyDays` the formula reads. The API builds its input with `buildInput` (src/forecast/forecast-input.ts);
 * the two differ in form only (similar stations always here, no deliveries) and give the same fc-stat-1.0.0
 * forecast (test/api/forecast-input-parity.e2e-spec.ts). TC-AI-01 uses productionInput (test/ai) instead.
 */
export function inputFor(
  data: SampleData,
  stationId: string,
  fuel: string,
  ref: string,
  historyDays: number = FC_STAT_1_0_0.historyDays,
): ForecastInput | null {
  const station = data.stations.find((s) => s.id === stationId);
  const capacityL = data.capacity.get(key(stationId, fuel));
  if (!station || capacityL === undefined) return null;
  const from = addDays(ref, -(historyDays - 1));
  const last = addDays(ref, 7);
  const similarStations: SimilarStationSales[] = data.stations
    .filter((s) => s.id !== stationId && data.capacity.has(key(s.id, fuel)))
    .map((s) => ({
      stationId: s.id,
      capacityL: data.capacity.get(key(s.id, fuel)) ?? 1,
      sameRegion: s.region === station.region,
      sales: between(data.sales.get(key(s.id, fuel)) ?? [], from, ref),
    }));
  const weather = Array.from({ length: 7 }, (_, i): WeatherDay => {
    const date = addDays(ref, i + 1);
    const w = data.weather.get(key(station.region, date));
    return w
      ? { date, available: true, temp_c: w.temp_c, condition: w.condition }
      : { date, available: false, code: 'ERR-AI-02', input: 'weather' };
  });
  return {
    stationId,
    fuelTypeId: fuel,
    referenceDate: ref,
    capacityL,
    sales: between(data.sales.get(key(stationId, fuel)) ?? [], from, ref),
    similarStations,
    weather,
    events: between(data.events.get(station.region) ?? [], addDays(ref, 1), last),
    calendar: between(data.calendar.get(station.region) ?? [], from, last),
    pastWeather: [],
    pastEvents: [],
    pastDeliveries: [],
  };
}

/** A: the same weekday one week earlier, or the latest earlier same weekday with sales (up to 4 weeks). */
function sameWeekdayLastWeek(own: Map<string, number>, target: string): number | null {
  for (let k = 1; k <= 4; k++) {
    const v = own.get(addDays(target, -7 * k));
    if (v !== undefined) return v;
  }
  return null;
}

/** The ALG-02 methods compared in P5-T3, all on the same fc-stat-1.0.0 litres. */
export type Method = 'S0' | 'S1' | 'S2';
export const METHODS: Record<Method, string> = {
  S0: 'the SDD: Eq. 8 per day (same weekday), Eq. 10 with 5% growth a day',
  S1: 'corrected (fc-stat-1.0.0): pooled cv per tank, sigma × sqrt(1 + 1/n), no growth',
  S2: 'S1 with 5% growth a day',
};
export const METHOD_ORDER: Method[] = ['S0', 'S1', 'S2'];
const METHOD_PARAMS: Record<Method, StatParams> = {
  S0: {
    ...FC_STAT_1_0_0,
    confidence: { ...FC_STAT_1_0_0.confidence, cvMethod: 'same_weekday' },
    band: { z: 1.28, growthPerDay: 0.05, baselineError: false },
  },
  S1: FC_STAT_1_0_0,
  S2: { ...FC_STAT_1_0_0, band: { ...FC_STAT_1_0_0.band, growthPerDay: 0.05 } },
};

/** One day's confidence and 80% band under one ALG-02 method. */
export interface DayAlg02 {
  confidence: number;
  low: number;
  high: number;
}

export interface Point {
  block: number;
  stationId: string;
  fuel: string;
  date: string;
  /** Horizon day d, 1 to 7. */
  day: number;
  actual: number;
  forecast: Record<Variant, number>;
  /** The fc-stat-1.0.0 litres (version C) with each ALG-02 method. */
  alg02: Record<Method, DayAlg02>;
  holiday: boolean;
  eve: boolean;
  ramadan: boolean;
}

/** Why a forecast is uncertain; a forecast can have several reasons. */
export type UncertainReason =
  'variation' | 'missing weather' | 'missing sales days' | 'short history';

/** The engine's labels in the backtest's words and order (unchanged printouts). */
const LABELS: [EngineReason, UncertainReason][] = [
  ['variation', 'variation'],
  ['missing_weather', 'missing weather'],
  ['missing_sales_days', 'missing sales days'],
  ['short_history', 'short history'],
];

/**
 * The reasons of an uncertain forecast, as the engine gives them (confidence.ts confidenceNotes, P5-T4):
 * `variation` when a day under 70% is under 70% from cv and the horizon alone; `missing weather` when a
 * day under 70% has no weather; `missing sales days` when g > 5%; `short history` for a similar-stations
 * baseline (capped at 60%).
 */
export function uncertainReasons(f: StatisticalForecast): UncertainReason[] {
  const reasons = f.result.confidenceNotes.reasons;
  return LABELS.filter(([engine]) => reasons.includes(engine)).map(([, label]) => label);
}

/** One forecast of the backtest (one tank, one block) under one ALG-02 method. */
export interface ForecastRecord {
  block: number;
  method: Method;
  stationId: string;
  fuel: string;
  overallConfidence: number;
  uncertain: boolean;
  reasons: UncertainReason[];
  /** Days whose cv came from the 28-day fallback or was unknown. */
  cvFallbackDays: number;
  /** Day 1's cv. */
  cv: number;
}

/** A normal series forecast as a new station: all but its last 10 sales days hidden. */
export interface NewStationPoint {
  block: number;
  stationId: string;
  fuel: string;
  day: number;
  actual: number;
  /** The litres from its own full history (version C). */
  own: number;
  /** The litres from similar stations, and each method's band. */
  litres: number;
  alg02: Record<Method, DayAlg02>;
}

export interface Backtest {
  points: Point[];
  forecasts: ForecastRecord[];
  newStation: NewStationPoint[];
}

/** Sales days a new station keeps in the new-station experiment. */
export const NEW_STATION_DAYS = 10;

/** Block 1 is the last week (reference date − 7 … − 1 days); block `blocks` is the oldest. */
export function runBacktest(data: SampleData, blocks: number): Backtest {
  const out: Backtest = { points: [], forecasts: [], newStation: [] };
  for (let b = 1; b <= blocks; b++) {
    const ref = addDays(data.referenceDate, -7 * b);
    for (const s of data.stations) {
      for (const fuel of data.fuels) blockPoints(out, data, b, s, fuel, ref);
    }
  }
  return out;
}

/** ALG-02 under each method, on one demand forecast. */
function byMethod(input: ForecastInput, demand: DemandForecast) {
  return Object.fromEntries(
    METHOD_ORDER.map((m) => [m, withConfidence(input, demand, METHOD_PARAMS[m])]),
  ) as Record<Method, StatisticalForecast>;
}

const dayAlg02 = (f: Record<Method, StatisticalForecast>, i: number) =>
  Object.fromEntries(
    METHOD_ORDER.map((m) => {
      const d = f[m].result.daily[i];
      return [m, { confidence: d?.confidence ?? 0, low: d?.bandLow ?? 0, high: d?.bandHigh ?? 0 }];
    }),
  ) as Record<Method, DayAlg02>;

function blockPoints(
  out: Backtest,
  data: SampleData,
  block: number,
  station: { id: string; region: string },
  fuel: string,
  ref: string,
): void {
  const input = inputFor(data, station.id, fuel, ref);
  const own = data.salesByDay.get(key(station.id, fuel));
  if (!input || !own) return;
  const demand = forecastDemand(input, FC_STAT_1_0_0);
  const stat = byMethod(input, demand);
  const results = { B: forecastDemand(input, PARAMS.B), D: forecastDemand(input, PARAMS.D) };
  for (const m of METHOD_ORDER) {
    const f = stat[m];
    out.forecasts.push({
      block,
      method: m,
      stationId: station.id,
      fuel,
      overallConfidence: f.result.overallConfidence,
      uncertain: f.result.uncertain,
      reasons: uncertainReasons(f),
      cvFallbackDays: f.variation.filter((v) => v.source === 'recent' || v.source === 'unknown')
        .length,
      cv: f.variation[0]?.cv ?? 0,
    });
  }
  const calendar = data.calendar.get(station.region) ?? [];
  const isHoliday = (d: string) => calendar.some((c) => c.date === d && c.holiday);
  demand.daily.forEach((day, i) => {
    const actual = own.get(day.date);
    const a = sameWeekdayLastWeek(own, day.date);
    if (actual === undefined || a === null) return;
    out.points.push({
      block,
      stationId: station.id,
      fuel,
      date: day.date,
      day: i + 1,
      actual,
      forecast: { A: a, B: litres(results.B, i), C: day.litres, D: litres(results.D, i) },
      alg02: dayAlg02(stat, i),
      holiday: isHoliday(day.date),
      eve: !isHoliday(day.date) && isHoliday(addDays(day.date, 1)),
      ramadan: calendar.some((c) => c.date === day.date && c.name === 'Ramadan'),
    });
  });
  if (demand.baseline === 'own') newStationPoints(out, input, demand, own, block);
}

/** The new-station experiment: the same tank with only its last 10 sales days, from similar stations. */
function newStationPoints(
  out: Backtest,
  input: ForecastInput,
  full: DemandForecast,
  own: Map<string, number>,
  block: number,
): void {
  const hidden = { ...input, sales: input.sales.slice(-NEW_STATION_DAYS) };
  const demand = forecastDemand(hidden, FC_STAT_1_0_0);
  const stat = byMethod(hidden, demand);
  demand.daily.forEach((day, i) => {
    const actual = own.get(day.date);
    if (actual === undefined) return;
    out.newStation.push({
      block,
      stationId: input.stationId,
      fuel: input.fuelTypeId,
      day: i + 1,
      actual,
      own: litres(full, i),
      litres: day.litres,
      alg02: dayAlg02(stat, i),
    });
  });
}

const litres = (r: DemandForecast, i: number) => r.daily[i]?.litres ?? 0;

export interface Metrics {
  n: number;
  /** Mean of |F − A| / A, in %. */
  mape: number;
  /** Σ(F − A) / ΣA, in % (mean signed error relative to sales). */
  bias: number;
}

/** MAPE and bias of forecast litres against actual sales (the definitions above; TC-AI-01 reuses them). */
export function errorMetrics(pairs: readonly { actual: number; forecast: number }[]): Metrics {
  if (pairs.length === 0) return { n: 0, mape: Number.NaN, bias: Number.NaN };
  let ape = 0;
  let err = 0;
  let sold = 0;
  for (const p of pairs) {
    ape += Math.abs(p.forecast - p.actual) / p.actual;
    err += p.forecast - p.actual;
    sold += p.actual;
  }
  return { n: pairs.length, mape: (100 * ape) / pairs.length, bias: (100 * err) / sold };
}

export function metrics(points: readonly Point[], v: Variant): Metrics {
  return errorMetrics(points.map((p) => ({ actual: p.actual, forecast: p.forecast[v] })));
}
