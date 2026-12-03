// The v1 sales history and external factors (P2-T5): three years of daily sales per station and fuel,
// built from the true rules in rules.ts and calendar.ts. Used by the database seed (P2-T6) and the CSV
// export for model experiments; the MVP fixtures keep their own history (src/history.ts), unchanged.
import { addDays, dayRange, weekdayIndex } from '../dates';
import { generateExternal as generateMvpExternal } from '../history';
import { FUEL_IDS, REFERENCE_DATE, REGIONS, SIZE_PROFILE, STATIONS, type FuelId } from '../master';
import { rngFor } from '../prng';
import { calendarDay } from './calendar';
import {
  EVENT_TYPES,
  HISTORY_END,
  HISTORY_RULES,
  HISTORY_START,
  HOLDOUT_START,
  STATION_PROFILES,
  WEEKLY_PROFILE,
} from './rules';

export type Condition = 'sunny' | 'cloudy' | 'rain';

export interface WeatherValue {
  temp_c: number;
  condition: Condition;
}
export interface EventValue {
  name: string;
  impact_pct: number;
}

export interface ExternalFactorRow {
  factor_date: string;
  area: string;
  kind: 'weather' | 'event' | 'calendar';
  value: WeatherValue | EventValue | { holiday: boolean; name: string };
  source: 'simulated';
}

export interface SalesHistoryRow {
  station_id: string;
  fuel_type_id: FuelId;
  sale_date: string;
  litres_sold: number;
  source: 'simulated';
}

/** One row per station, fuel and day, observed or not: the ground truth, for evaluation only. */
export interface TruthRow {
  station_id: string;
  fuel_type_id: FuelId;
  sale_date: string;
  split: 'train' | 'holdout';
  /** Litres in sales_history, or null when the day has no row. */
  litres_sold: number | null;
  missing_reason: 'random' | 'outage_gap' | 'short_history' | null;
  /** Expected litres before noise and outliers. */
  expected_l: number;
  base_l: number;
  trend: number;
  yearly: number;
  weekly: number;
  calendar: number;
  calendar_effects: string;
  weather: number;
  event: number;
  noise: number;
  outlier: 'pump_outage' | 'fleet_fill' | null;
  outlier_factor: number;
}

export interface HistoryResult {
  sales: SalesHistoryRow[];
  external: ExternalFactorRow[];
  truth: TruthRow[];
  /** Base litres per series (station|fuel). */
  base: Map<string, number>;
}

const regionKey = (region: string, day: string) => `${region}|${day}`;
const round4 = (x: number) => Math.round(x * 10000) / 10000;

function dayOfYear(day: string): number {
  const start = Date.parse(`${day.slice(0, 4)}-01-01T00:00:00Z`);
  return Math.round((Date.parse(`${day}T00:00:00Z`) - start) / 86_400_000) + 1;
}

/** Years from HISTORY_END to the day (negative in the past). */
function yearsFromEnd(day: string): number {
  return (
    (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${HISTORY_END}T00:00:00Z`)) /
    (365.25 * 86_400_000)
  );
}

function weatherFactor(w: WeatherValue | undefined): number {
  const r = HISTORY_RULES.weather;
  if (!w) return 1;
  let f = 1;
  if (w.condition === 'rain') f *= r.rain;
  if (w.temp_c >= r.hotFromC) f *= r.hot;
  if (w.temp_c <= r.coldUpToC) f *= r.cold;
  return f;
}

/** Weather and event values by region|day, as the sales rules read them. */
interface ExternalMaps {
  weather: Map<string, WeatherValue>;
  events: Map<string, EventValue>;
}

/** Chance of rain per month (January first). */
const RAIN_CHANCE = [0.3, 0.28, 0.22, 0.15, 0.08, 0.03, 0.01, 0.02, 0.1, 0.18, 0.15, 0.28];

/** Weather, events and calendar rows: generated for the history, the MVP's values for the forecast week. */
function generateExternalRows(): { rows: ExternalFactorRow[] } & ExternalMaps {
  const rows: ExternalFactorRow[] = [];
  const maps: ExternalMaps = { weather: new Map(), events: new Map() };
  for (const region of REGIONS) addRegionHistory(region, rows, maps);
  addForecastWeek(rows);
  addCalendarRows(rows);
  rows.sort(
    (a, b) =>
      a.factor_date.localeCompare(b.factor_date) ||
      a.area.localeCompare(b.area) ||
      a.kind.localeCompare(b.kind),
  );
  return { rows, ...maps };
}

function simulatedTemp(day: string, z: number): number {
  return Math.round(19 + 10 * Math.cos((2 * Math.PI * (dayOfYear(day) - 205)) / 365.25) + 3 * z);
}

function simulatedCondition(day: string, uRain: number, uCloud: number): Condition {
  const month = Number(day.slice(5, 7));
  if (uRain < (RAIN_CHANCE[month - 1] ?? 0.1)) return 'rain';
  return uCloud < 0.4 ? 'cloudy' : 'sunny';
}

/** The generated weather and events of one region over the history. */
function addRegionHistory(region: string, rows: ExternalFactorRow[], maps: ExternalMaps): void {
  const rng = rngFor('v1-external', region);
  for (const day of dayRange(HISTORY_START, HISTORY_END)) {
    // Fixed number of draws per day, so a change in one rule never shifts the others.
    const z = rng.normal();
    const uRain = rng.next();
    const uCloud = rng.next();
    const uMissing = rng.next();
    const uEvent = rng.next();
    const uEventType = rng.next();
    if (uMissing >= HISTORY_RULES.weatherMissingChance) {
      const w = {
        temp_c: simulatedTemp(day, z),
        condition: simulatedCondition(day, uRain, uCloud),
      };
      maps.weather.set(regionKey(region, day), w);
      rows.push({ factor_date: day, area: region, kind: 'weather', value: w, source: 'simulated' });
    }
    if (uEvent < HISTORY_RULES.eventChancePerRegionDay) {
      const type = EVENT_TYPES[Math.floor(uEventType * EVENT_TYPES.length)] ?? EVENT_TYPES[0];
      const e = { name: type.name, impact_pct: type.impact_pct };
      maps.events.set(regionKey(region, day), e);
      rows.push({ factor_date: day, area: region, kind: 'event', value: e, source: 'simulated' });
    }
  }
}

/**
 * The forecast week (03–09 Nov) uses the MVP's weather and events, so the seeded forecasts'
 * explanations match the stored factors.
 */
function addForecastWeek(rows: ExternalFactorRow[]): void {
  const mvp = generateMvpExternal();
  for (const region of REGIONS)
    for (const day of dayRange(addDays(REFERENCE_DATE, 1), addDays(REFERENCE_DATE, 7))) {
      const w = mvp.weather.get(regionKey(region, day));
      if (w)
        rows.push({
          factor_date: day,
          area: region,
          kind: 'weather',
          value: { ...w },
          source: 'simulated',
        });
      for (const e of mvp.events.get(regionKey(region, day)) ?? [])
        rows.push({
          factor_date: day,
          area: region,
          kind: 'event',
          value: { ...e },
          source: 'simulated',
        });
    }
}

/** Calendar rows (national, written once per region so they join on station.region). */
function addCalendarRows(rows: ExternalFactorRow[]): void {
  for (const day of dayRange(HISTORY_START, addDays(REFERENCE_DATE, 7))) {
    const entry = calendarDay(day).entry;
    if (!entry) continue;
    for (const region of REGIONS)
      rows.push({
        factor_date: day,
        area: region,
        kind: 'calendar',
        value: { ...entry },
        source: 'simulated',
      });
  }
}

type HistoryStation = (typeof STATIONS)[number];
type StationProfile = NonNullable<(typeof STATION_PROFILES)[string]>;
type SeriesOutput = Pick<HistoryResult, 'sales' | 'truth' | 'base'>;

export function generateHistory(): HistoryResult {
  const { rows: external, weather, events } = generateExternalRows();
  const out: SeriesOutput = { sales: [], truth: [], base: new Map() };
  for (const st of STATIONS) {
    const profile = STATION_PROFILES[st.id];
    if (!profile) throw new Error(`No station profile for ${st.id}`);
    for (const fuel of FUEL_IDS) generateSeries(st, fuel, profile, { weather, events }, out);
  }
  return { sales: out.sales, external, truth: out.truth, base: out.base };
}

/** One station and fuel over the history: a sales row per observed day, a truth row per day. */
function generateSeries(
  st: HistoryStation,
  fuel: FuelId,
  profile: StationProfile,
  maps: ExternalMaps,
  out: SeriesOutput,
): void {
  const r = HISTORY_RULES;
  const rng = rngFor('v1-sales', st.id, fuel);
  const b = SIZE_PROFILE[st.size][fuel].daily * rng.uniform(r.baseSpread[0], r.baseSpread[1]);
  out.base.set(`${st.id}|${fuel}`, b);
  const sigma = profile.noise;
  const rho = r.noiseAutocorrelation;
  let e = 0;
  for (const day of dayRange(HISTORY_START, HISTORY_END)) {
    // Fixed number of draws per day (see addRegionHistory).
    const z = rng.normal();
    const uOutlier = rng.next();
    const uOutlierType = rng.next();
    const uOutlierSize = rng.next();
    const uMissing = rng.next();

    e = rho * e + Math.sqrt(1 - rho * rho) * sigma * z;
    const noise = Math.exp(e - (sigma * sigma) / 2);
    const f = expectedLitres(st, profile, day, b, maps);
    const o = drawOutlier(uOutlier, uOutlierType, uOutlierSize);
    const litres = Math.max(0, Math.round(f.expected * noise * o.factor));
    const missingReason = missingReasonOf(st.id, fuel, day, uMissing);

    if (!missingReason)
      out.sales.push({
        station_id: st.id,
        fuel_type_id: fuel,
        sale_date: day,
        litres_sold: litres,
        source: 'simulated',
      });
    out.truth.push({
      station_id: st.id,
      fuel_type_id: fuel,
      sale_date: day,
      split: day >= HOLDOUT_START ? 'holdout' : 'train',
      litres_sold: missingReason ? null : litres,
      missing_reason: missingReason,
      expected_l: Math.round(f.expected * 100) / 100,
      base_l: Math.round(b * 100) / 100,
      trend: round4(f.trend),
      yearly: round4(f.yearly),
      weekly: f.weekly,
      calendar: round4(f.cal.factor),
      calendar_effects: f.cal.effects.join(' '),
      weather: round4(f.w),
      event: round4(f.eventF),
      noise: round4(noise),
      outlier: o.outlier,
      outlier_factor: round4(o.factor),
    });
  }
}

/** The true rules of one day: every factor, and the expected litres before noise and outliers. */
function expectedLitres(
  st: HistoryStation,
  profile: StationProfile,
  day: string,
  b: number,
  maps: ExternalMaps,
) {
  const r = HISTORY_RULES;
  const trend = 1 + (r.networkTrendPerYear + profile.drift) * yearsFromEnd(day);
  const angle = (2 * Math.PI * (dayOfYear(day) - r.yearly.peakDayOfYear)) / 365.25;
  const yearly =
    1 + r.yearly.a * profile.summer * Math.cos(angle) + r.yearly.b * Math.cos(2 * angle);
  const weekly = WEEKLY_PROFILE[profile.archetype][weekdayIndex(day)] ?? 1;
  const cal = calendarDay(day);
  const w = weatherFactor(maps.weather.get(regionKey(st.region, day)));
  const ev = maps.events.get(regionKey(st.region, day));
  const eventF = ev ? 1 + ev.impact_pct / 100 : 1;
  const expected = b * trend * yearly * weekly * cal.factor * w * eventF;
  return { trend, yearly, weekly, cal, w, eventF, expected };
}

/** A pump outage or a fleet fill on a few days (HISTORY_RULES.outlierChance). */
function drawOutlier(
  uOutlier: number,
  uOutlierType: number,
  uOutlierSize: number,
): { outlier: TruthRow['outlier']; factor: number } {
  const r = HISTORY_RULES;
  if (uOutlier >= r.outlierChance) return { outlier: null, factor: 1 };
  const outage = uOutlierType < 0.5;
  const [lo, hi] = outage ? r.outage : r.fleetFill;
  return { outlier: outage ? 'pump_outage' : 'fleet_fill', factor: lo + (hi - lo) * uOutlierSize };
}

/** Why a day has no sales row: the short series, the outage gap, a random gap, or null (observed). */
function missingReasonOf(
  stationId: string,
  fuel: FuelId,
  day: string,
  uMissing: number,
): TruthRow['missing_reason'] {
  const r = HISTORY_RULES;
  const shortFrom = addDays(HISTORY_END, -(r.shortHistory.days - 1));
  if (stationId === r.shortHistory.station && fuel === r.shortHistory.fuel && day < shortFrom)
    return 'short_history';
  if (stationId === r.outageGap.station && day >= r.outageGap.from && day <= r.outageGap.to)
    return 'outage_gap';
  return uMissing < r.missingChance ? 'random' : null;
}
