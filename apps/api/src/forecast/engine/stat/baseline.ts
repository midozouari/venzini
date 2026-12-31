// ALG-01 Equation 2: the weekday baseline, with the 28-day fallback (SDD 5.9.1).
import type { StatParams } from './fc-stat.params';
import { addDays } from '../../../data/dates';
import { daysEndingOn, mean } from './days';
import type { Series } from './sales-series';

export interface Baseline {
  litres: number;
  /** True when fewer than 2 same-weekday values existed and the 28-day mean was used. */
  degraded: boolean;
  /** The days the mean was taken over. */
  days: string[];
}

/**
 * The mean of the same weekday as `target` over the last 4 weeks, using only days up to `lastKnown`
 * that have sales and are not in `excluded` (holidays), when at least 2 such days exist (Eq. 2).
 * Otherwise the mean of the last 28 days up to `lastKnown`, with the same exclusions, marked degraded.
 * Null when even that has no day.
 */
export function weekdayBaseline(
  series: Series,
  target: string,
  lastKnown: string,
  excluded: ReadonlySet<string>,
  params: StatParams['weekday'],
): Baseline | null {
  const usable = (d: string) => d <= lastKnown && series.has(d) && !excluded.has(d);
  const same = Array.from({ length: params.weeks }, (_, i) => addDays(target, -7 * (i + 1))).filter(
    usable,
  );
  if (same.length >= params.minValues) {
    return { litres: mean(same.map((d) => series.get(d) ?? 0)), degraded: false, days: same };
  }
  const recent = daysEndingOn(lastKnown, params.fallbackDays).filter(usable);
  if (recent.length === 0) return null;
  return { litres: mean(recent.map((d) => series.get(d) ?? 0)), degraded: true, days: recent };
}
