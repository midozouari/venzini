// ALG-01 multipliers (SDD 5.9.1): season (Eq. 3), weather, events (Eq. 4), calendar and orders (Eq. 5),
// and the average weekly impact of a factor (Eq. 7). Each multiplier is 1 when it has no effect.
import type { LocalEvent, WeatherDay } from '@venzini/contracts';
import type { CalendarEntry } from '../../../data/data.types';
import { weekdayBaseline } from './baseline';
import { addDays } from '../../../data/dates';
import { clamp, daysEndingOn, mean, monthOf } from './days';
import type { StatParams } from './fc-stat.params';
import type { Series } from './sales-series';

export interface Multiplier {
  value: number;
  /** False when the factor could not be computed and 1 was used. */
  available: boolean;
}

const NEUTRAL: Multiplier = { value: 1, available: false };

/** I(m): the average daily sales of month m ÷ the average daily sales of the year (Eq. 3). */
export type MonthlyIndexes = ReadonlyMap<number, number>;

/**
 * The monthly indexes over the year up to the reference date. Null with less than a year of history
 * (no sales on or before the first day of that year) or when the year sold nothing.
 */
export function monthlyIndexes(
  series: Series,
  referenceDate: string,
  params: StatParams['season'],
): MonthlyIndexes | null {
  const year = daysEndingOn(referenceDate, params.windowDays);
  const first = year[0] ?? referenceDate;
  if (![...series.keys()].some((d) => d <= first)) return null;
  const byMonth = new Map<number, number[]>();
  const all: number[] = [];
  for (const d of year) {
    const litres = series.get(d);
    if (litres === undefined) continue;
    all.push(litres);
    const values = byMonth.get(monthOf(d)) ?? [];
    values.push(litres);
    byMonth.set(monthOf(d), values);
  }
  const yearly = mean(all);
  if (!(yearly > 0)) return null;
  return new Map([...byMonth].map(([m, v]) => [m, mean(v) / yearly]));
}

/**
 * Eq. 3: clamp(I(target month) / I(denominator), 0.80, 1.25). The denominator is the mean index of the
 * given months (the reference month in fc-stat-1.0.0). 1, not available, when an index is missing.
 */
export function seasonFactor(
  indexes: MonthlyIndexes | null,
  targetMonth: number,
  denominatorMonths: readonly number[],
  params: StatParams['season'],
): Multiplier {
  const numerator = indexes?.get(targetMonth);
  const denominators = denominatorMonths.map((m) => indexes?.get(m));
  if (numerator === undefined || denominators.length === 0) return NEUTRAL;
  if (denominators.some((d) => d === undefined)) return NEUTRAL;
  const denominator = mean(denominators as number[]);
  if (!(denominator > 0)) return NEUTRAL;
  return { value: clamp(numerator / denominator, params.min, params.max), available: true };
}

/** The weather table: ≥ 30 °C → 1.04, rain → 0.95, both multiply. Missing weather: 1, not available. */
export function weatherFactor(day: WeatherDay, params: StatParams['weather']): Multiplier {
  if (!day.available) return NEUTRAL;
  const hot = day.temp_c >= params.hotFromC ? params.hot : 1;
  const rain = day.condition === 'rain' ? params.rain : 1;
  return { value: hot * rain, available: true };
}

/** Eq. 4: 1 + Σ impact_pct / 100 over the day's events; 1 without event. */
export function eventFactor(events: readonly LocalEvent[]): number {
  return 1 + events.reduce((sum, e) => sum + e.impact_pct, 0) / 100;
}

/** The days with a `holiday: true` calendar row (Ramadan rows are not holidays). */
export function holidayDays(calendar: readonly CalendarEntry[]): Set<string> {
  return new Set(calendar.filter((c) => c.holiday).map((c) => c.date));
}

/**
 * The multiplier applied on a holiday. Estimated (fc-stat-1.0.0): over the year up to the reference date,
 * the total sales of the holidays that have sales and a baseline ÷ the total of those baselines, clamped
 * to [0.80, 1.25]; 1, not available, with fewer than 5 such holidays. Fixed: the SDD draft's 1.10.
 */
export function holidayFactor(
  series: Series,
  holidays: ReadonlySet<string>,
  excluded: ReadonlySet<string>,
  referenceDate: string,
  params: StatParams,
): Multiplier {
  const p = params.holiday;
  if (p.mode === 'fixed') return { value: p.fixed, available: true };
  let sold = 0;
  let expected = 0;
  let used = 0;
  for (const day of daysEndingOn(referenceDate, p.windowDays)) {
    const litres = series.get(day);
    if (!holidays.has(day) || litres === undefined) continue;
    const base = weekdayBaseline(series, day, addDays(day, -1), excluded, params.weekday);
    if (!base) continue;
    sold += litres;
    expected += base.litres;
    used += 1;
  }
  if (used < p.minHolidays || !(expected > 0)) return NEUTRAL;
  return { value: clamp(sold / expected, p.min, p.max), available: true };
}

/** Eq. 5 is neutral in Phase 5 (docs/sdd-deviations.md, P5-T1): 1, not available. */
export function ordersFactor(): Multiplier {
  return NEUTRAL;
}

/** Eq. 7: 100 × the mean over the 7 days of (m − 1), in % to one decimal. */
export function impactPct(multipliers: readonly number[]): number {
  return Math.round(mean(multipliers.map((m) => m - 1)) * 1000) / 10 || 0; // never −0
}
