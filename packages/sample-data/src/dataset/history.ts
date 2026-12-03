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

/** Weather, events and calendar rows: generated for the history, the MVP's values for the forecast week. */
// eslint-disable-next-line complexity -- MVP baseline P2-T8 (17)
function generateExternalRows(): {
  rows: ExternalFactorRow[];
  weather: Map<string, WeatherValue>;
  events: Map<string, EventValue>;
} {
  const rows: ExternalFactorRow[] = [];
  const weather = new Map<string, WeatherValue>();
  const events = new Map<string, EventValue>();
  const rainChance = [0.3, 0.28, 0.22, 0.15, 0.08, 0.03, 0.01, 0.02, 0.1, 0.18, 0.15, 0.28];

  for (const region of REGIONS) {
    const rng = rngFor('v1-external', region);
    for (const day of dayRange(HISTORY_START, HISTORY_END)) {
      // Fixed number of draws per day, so a change in one rule never shifts the others.
      const z = rng.normal();
      const uRain = rng.next();
      const uCloud = rng.next();
      const uMissing = rng.next();
      const uEvent = rng.next();
      const uEventType = rng.next();
      const temp = Math.round(
        19 + 10 * Math.cos((2 * Math.PI * (dayOfYear(day) - 205)) / 365.25) + 3 * z,
      );
      const month = Number(day.slice(5, 7));
      const condition: Condition =
        uRain < (rainChance[month - 1] ?? 0.1) ? 'rain' : uCloud < 0.4 ? 'cloudy' : 'sunny';
      if (uMissing >= HISTORY_RULES.weatherMissingChance) {
        const w = { temp_c: temp, condition };
        weather.set(regionKey(region, day), w);
        rows.push({
          factor_date: day,
          area: region,
          kind: 'weather',
          value: w,
          source: 'simulated',
        });
      }
      if (uEvent < HISTORY_RULES.eventChancePerRegionDay) {
        const type = EVENT_TYPES[Math.floor(uEventType * EVENT_TYPES.length)] ?? EVENT_TYPES[0];
        const e = { name: type.name, impact_pct: type.impact_pct };
        events.set(regionKey(region, day), e);
        rows.push({ factor_date: day, area: region, kind: 'event', value: e, source: 'simulated' });
      }
    }
  }

  // The forecast week (03–09 Nov) uses the MVP's weather and events, so the seeded forecasts'
  // explanations match the stored factors.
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

  // Calendar rows (national, written once per region so they join on station.region).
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

  rows.sort(
    (a, b) =>
      a.factor_date.localeCompare(b.factor_date) ||
      a.area.localeCompare(b.area) ||
      a.kind.localeCompare(b.kind),
  );
  return { rows, weather, events };
}

// eslint-disable-next-line complexity -- MVP baseline P2-T8 (20)
export function generateHistory(): HistoryResult {
  const { rows: external, weather, events } = generateExternalRows();
  const sales: SalesHistoryRow[] = [];
  const truth: TruthRow[] = [];
  const base = new Map<string, number>();
  const r = HISTORY_RULES;
  const days = dayRange(HISTORY_START, HISTORY_END);
  const shortFrom = addDays(HISTORY_END, -(r.shortHistory.days - 1));

  for (const st of STATIONS) {
    const profile = STATION_PROFILES[st.id];
    if (!profile) throw new Error(`No station profile for ${st.id}`);
    for (const fuel of FUEL_IDS) {
      const rng = rngFor('v1-sales', st.id, fuel);
      const b = SIZE_PROFILE[st.size][fuel].daily * rng.uniform(r.baseSpread[0], r.baseSpread[1]);
      base.set(`${st.id}|${fuel}`, b);
      const sigma = profile.noise;
      const rho = r.noiseAutocorrelation;
      let e = 0;
      for (const day of days) {
        // Fixed number of draws per day (see generateExternalRows).
        const z = rng.normal();
        const uOutlier = rng.next();
        const uOutlierType = rng.next();
        const uOutlierSize = rng.next();
        const uMissing = rng.next();

        e = rho * e + Math.sqrt(1 - rho * rho) * sigma * z;
        const noise = Math.exp(e - (sigma * sigma) / 2);
        const trend = 1 + (r.networkTrendPerYear + profile.drift) * yearsFromEnd(day);
        const angle = (2 * Math.PI * (dayOfYear(day) - r.yearly.peakDayOfYear)) / 365.25;
        const yearly =
          1 + r.yearly.a * profile.summer * Math.cos(angle) + r.yearly.b * Math.cos(2 * angle);
        const weekly = WEEKLY_PROFILE[profile.archetype][weekdayIndex(day)] ?? 1;
        const cal = calendarDay(day);
        const w = weatherFactor(weather.get(regionKey(st.region, day)));
        const ev = events.get(regionKey(st.region, day));
        const eventF = ev ? 1 + ev.impact_pct / 100 : 1;
        const expected = b * trend * yearly * weekly * cal.factor * w * eventF;

        let outlier: TruthRow['outlier'] = null;
        let outlierFactor = 1;
        if (uOutlier < r.outlierChance) {
          const [lo, hi] = uOutlierType < 0.5 ? r.outage : r.fleetFill;
          outlier = uOutlierType < 0.5 ? 'pump_outage' : 'fleet_fill';
          outlierFactor = lo + (hi - lo) * uOutlierSize;
        }
        const litres = Math.max(0, Math.round(expected * noise * outlierFactor));

        const inGap =
          st.id === r.outageGap.station && day >= r.outageGap.from && day <= r.outageGap.to;
        const isShort =
          st.id === r.shortHistory.station && fuel === r.shortHistory.fuel && day < shortFrom;
        const missingReason: TruthRow['missing_reason'] = isShort
          ? 'short_history'
          : inGap
            ? 'outage_gap'
            : uMissing < r.missingChance
              ? 'random'
              : null;

        if (!missingReason)
          sales.push({
            station_id: st.id,
            fuel_type_id: fuel,
            sale_date: day,
            litres_sold: litres,
            source: 'simulated',
          });
        truth.push({
          station_id: st.id,
          fuel_type_id: fuel,
          sale_date: day,
          split: day >= HOLDOUT_START ? 'holdout' : 'train',
          litres_sold: missingReason ? null : litres,
          missing_reason: missingReason,
          expected_l: Math.round(expected * 100) / 100,
          base_l: Math.round(b * 100) / 100,
          trend: round4(trend),
          yearly: round4(yearly),
          weekly,
          calendar: round4(cal.factor),
          calendar_effects: cal.effects.join(' '),
          weather: round4(w),
          event: round4(eventF),
          noise: round4(noise),
          outlier,
          outlier_factor: round4(outlierFactor),
        });
      }
    }
  }
  return { sales, external, truth, base };
}
