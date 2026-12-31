// Small helpers of the forecast engines.
import { addDays } from '../../../data/dates';

/** 1 … 12 */
export function monthOf(day: string): number {
  return Number(day.slice(5, 7));
}

/** The `count` days ending on `last`, oldest first. */
export function daysEndingOn(last: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addDays(last, i - count + 1));
}

export function mean(values: readonly number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
