// The factor breakdown of a demand forecast (FR-22, SDD 5.9.1 Equation 7): each engine factor once, with
// its average weekly impact and the values its fixed sentence needs (ALG-08, TPL-FC-01 to 06).
import type { LocalEvent } from '@venzini/contracts';
import type { CalendarEntry } from '../../../data/data.types';
import type { FactorResult } from '../forecast-engine';
import { impactPct, type MonthlyIndexes, type Multiplier } from './factors';
import type { DemandDay, DemandMultipliers } from './demand.types';
import { monthOf } from './days';

export interface FactorSources {
  referenceDate: string;
  daily: readonly DemandDay[];
  calendar: readonly CalendarEntry[];
  events: readonly LocalEvent[];
  indexes: MonthlyIndexes | null;
  holiday: Multiplier;
  orders: Multiplier;
}

const wholePct = (m: number) => Math.round((m - 1) * 100) || 0;

export function buildFactors(src: FactorSources): FactorResult[] {
  const impact = (k: keyof DemandMultipliers) => impactPct(src.daily.map((d) => d.multipliers[k]));
  const day1 = src.daily[0]!;
  const month = monthOf(day1.date);
  const index = src.indexes?.get(month);
  return [
    {
      factor: 'recent_sales',
      impactPct: 0,
      available: true,
      averageLitres: Math.round(day1.baselineLitres),
      day: day1.date,
      degraded: day1.degraded,
    },
    {
      factor: 'seasonality',
      impactPct: impact('season'),
      available: src.daily.every((d) => d.seasonAvailable),
      month,
      indexPct: index === undefined ? 0 : wholePct(index),
      change: monthChange(src),
    },
    weatherResult(src.daily, impact('weather')),
    eventResult(src, impact('event')),
    calendarResult(src, impact('calendar')),
    {
      factor: 'previous_orders',
      impactPct: impact('orders'),
      available: src.orders.available,
      ratioPct: null,
    },
  ];
}

/**
 * TPL-FC-16: the first target month other than the reference month, and how its index usually compares
 * with the reference month's (unclamped, in whole %). Null when the week stays in the reference month or
 * an index is missing (then the factor is not available).
 */
function monthChange(
  src: FactorSources,
): { month: number; refMonth: number; usualPct: number } | null {
  const refMonth = monthOf(src.referenceDate);
  const other = src.daily.find((d) => monthOf(d.date) !== refMonth);
  if (!other) return null;
  const month = monthOf(other.date);
  const target = src.indexes?.get(month);
  const ref = src.indexes?.get(refMonth);
  if (target === undefined || ref === undefined || !(ref > 0)) return null;
  return { month, refMonth, usualPct: wholePct(target / ref) };
}

/** TPL-FC-03: the day where weather moves demand most (the first of equals); days without weather. */
function weatherResult(daily: readonly DemandDay[], impactValue: number): FactorResult {
  const effect = (d: DemandDay) => Math.abs(d.multipliers.weather - 1);
  const top = daily
    .filter((d) => d.weather.available && effect(d) > 0)
    .reduce<DemandDay | null>((best, d) => (best && effect(best) >= effect(d) ? best : d), null);
  const w = top?.weather;
  return {
    factor: 'weather',
    impactPct: impactValue,
    available: daily.every((d) => d.weather.available),
    strongest:
      top && w?.available
        ? {
            date: top.date,
            condition: w.condition,
            tempC: w.temp_c,
            effectPct: Math.round((top.multipliers.weather - 1) * 1000) / 10,
          }
        : null,
    missingDays: daily.filter((d) => !d.weather.available).length,
  };
}

/** TPL-FC-04: the first event of the week. */
function eventResult(src: FactorSources, impactValue: number): FactorResult {
  const days = new Set(src.daily.map((d) => d.date));
  const first = [...src.events]
    .filter((e) => days.has(e.date))
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  return {
    factor: 'local_events',
    impactPct: impactValue,
    available: true,
    event: first ? { date: first.date, name: first.name, impactPct: first.impact_pct } : null,
  };
}

/** TPL-FC-05: the first holiday of the week and the estimated holiday multiplier, in %. */
function calendarResult(src: FactorSources, impactValue: number): FactorResult {
  const days = new Set(src.daily.map((d) => d.date));
  const first = src.calendar
    .filter((c) => c.holiday && days.has(c.date))
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  return {
    factor: 'calendar',
    impactPct: impactValue,
    // A week without holiday needs no estimate: the factor is 1 and known.
    available: !first || src.holiday.available,
    holiday: first
      ? { date: first.date, name: first.name, effectPct: wholePct(src.holiday.value) }
      : null,
  };
}
