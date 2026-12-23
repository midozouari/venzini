// P5-T2 backtest of the statistical forecast (ALG-01) on the sample data: rolling weekly blocks, each
// forecast from the sales up to its reference date only. Not the TC-AI-01 evaluation (P5-T7).
// Reads the seed's tables (sales_history, external_factor, station, tank), never the generator's truth.
import type { LocalEvent, WeatherDay } from '@venzini/contracts';
import { buildDataset } from '@venzini/sample-data/dataset';
import type { CalendarEntry, SalesDay } from '../../src/data/data.types';
import type { ForecastInput, SimilarStationSales } from '../../src/forecast/engine/forecast-engine';
import { addDays } from '../../src/forecast/engine/stat/days';
import { forecastDemand } from '../../src/forecast/engine/stat/demand';
import type { DemandForecast } from '../../src/forecast/engine/stat/demand.types';
import { FC_STAT_1_0_0, type DemandParams } from '../../src/forecast/engine/stat/fc-stat.params';

export type Variant = 'A' | 'B' | 'C' | 'D';
export const VARIANTS: Record<Variant, string> = {
  A: 'same weekday last week',
  B: 'plain SDD formula (holiday 1.10, holidays kept in the baseline)',
  C: 'fc-stat-1.0.0 (estimated holiday factor, holidays left out of the baseline)',
  D: 'C with the season denominator from the months of the baseline days',
};

/** B: the SDD draft as written. */
const PLAIN: DemandParams = {
  ...FC_STAT_1_0_0,
  holiday: { ...FC_STAT_1_0_0.holiday, mode: 'fixed', excludeFromBaseline: false },
};
/** D: measured only, never shipped. */
const BASELINE_MONTHS: DemandParams = {
  ...FC_STAT_1_0_0,
  season: { ...FC_STAT_1_0_0.season, denominator: 'baseline_days' },
};
const PARAMS: Record<Exclude<Variant, 'A'>, DemandParams> = {
  B: PLAIN,
  C: FC_STAT_1_0_0,
  D: BASELINE_MONTHS,
};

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
}

const key = (a: string, b: string) => `${a}|${b}`;

export function loadSampleData(): SampleData {
  const { dataset } = buildDataset();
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
    fuels: [...new Set(dataset.tank.map((t) => t.fuel_type_id))].sort(),
    capacity: new Map(dataset.tank.map((t) => [key(t.station_id, t.fuel_type_id), t.capacity_l])),
    sales,
    salesByDay: new Map([...sales].map(([k, v]) => [k, new Map(v.map((s) => [s.date, s.litres]))])),
    weather: new Map(),
    events: new Map(),
    calendar: new Map(),
  };
  for (const row of dataset.external_factor) addFactor(data, row);
  return data;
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

/** The ForecastInput ForecastModule will build in P5-T4, from the sample data, for one reference date. */
export function inputFor(
  data: SampleData,
  stationId: string,
  fuel: string,
  ref: string,
): ForecastInput | null {
  const station = data.stations.find((s) => s.id === stationId);
  const capacityL = data.capacity.get(key(stationId, fuel));
  if (!station || capacityL === undefined) return null;
  const from = addDays(ref, -(FC_STAT_1_0_0.historyDays - 1));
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

export interface Point {
  block: number;
  stationId: string;
  fuel: string;
  date: string;
  actual: number;
  forecast: Record<Variant, number>;
  holiday: boolean;
  eve: boolean;
  ramadan: boolean;
}

/** Block 1 is the last week (reference date − 7 … − 1 days); block `blocks` is the oldest. */
export function runBacktest(data: SampleData, blocks: number): Point[] {
  const points: Point[] = [];
  for (let b = 1; b <= blocks; b++) {
    const ref = addDays(data.referenceDate, -7 * b);
    for (const s of data.stations) {
      for (const fuel of data.fuels) points.push(...blockPoints(data, b, s, fuel, ref));
    }
  }
  return points;
}

function blockPoints(
  data: SampleData,
  block: number,
  station: { id: string; region: string },
  fuel: string,
  ref: string,
): Point[] {
  const input = inputFor(data, station.id, fuel, ref);
  const own = data.salesByDay.get(key(station.id, fuel));
  if (!input || !own) return [];
  const results = {
    B: forecastDemand(input, PARAMS.B),
    C: forecastDemand(input, PARAMS.C),
    D: forecastDemand(input, PARAMS.D),
  };
  const calendar = data.calendar.get(station.region) ?? [];
  const isHoliday = (d: string) => calendar.some((c) => c.date === d && c.holiday);
  const out: Point[] = [];
  results.C.daily.forEach((day, i) => {
    const actual = own.get(day.date);
    const a = sameWeekdayLastWeek(own, day.date);
    if (actual === undefined || a === null) return;
    out.push({
      block,
      stationId: station.id,
      fuel,
      date: day.date,
      actual,
      forecast: { A: a, B: litres(results.B, i), C: day.litres, D: litres(results.D, i) },
      holiday: isHoliday(day.date),
      eve: !isHoliday(day.date) && isHoliday(addDays(day.date, 1)),
      ramadan: calendar.some((c) => c.date === day.date && c.name === 'Ramadan'),
    });
  });
  return out;
}

const litres = (r: DemandForecast, i: number) => r.daily[i]?.litres ?? 0;

export interface Metrics {
  n: number;
  /** Mean of |F − A| / A, in %. */
  mape: number;
  /** Σ(F − A) / ΣA, in % (mean signed error relative to sales). */
  bias: number;
}

export function metrics(points: readonly Point[], v: Variant): Metrics {
  if (points.length === 0) return { n: 0, mape: Number.NaN, bias: Number.NaN };
  let ape = 0;
  let err = 0;
  let sold = 0;
  for (const p of points) {
    ape += Math.abs(p.forecast[v] - p.actual) / p.actual;
    err += p.forecast[v] - p.actual;
    sold += p.actual;
  }
  return { n: points.length, mape: (100 * ape) / points.length, bias: (100 * err) / sold };
}
