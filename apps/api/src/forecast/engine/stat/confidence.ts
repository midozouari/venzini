// ALG-02 (SDD 5.9.2), the confidence part of fc-stat-1.0.0: how far each forecast day can be trusted, its
// 80% band and the week's uncertain flag (Equations 8 to 12), all from how much the sales vary. Equations
// 8 and 10 are corrected (docs/sdd-deviations.md, P5-T3); the SDD's versions stay measurable. Pure.
import { capSimilarStationsConfidence, isUncertain } from '@venzini/contracts';
import {
  UNCERTAIN_REASON_ORDER,
  type ConfidenceNotes,
  type SimilarStationSales,
  type UncertainReason,
} from '../forecast-engine';
import { weekdayBaseline } from './baseline';
import { addDays } from '../../../data/dates';
import { clamp, daysEndingOn, mean } from './days';
import type { StatParams } from './fc-stat.params';
import { toSeries, type Series } from './sales-series';

/**
 * Where cv came from: pooled over the weekdays (corrected Eq. 8), the same weekday (the SDD's Eq. 8),
 * the similar stations, the last 28 days, or neither (`unknownCv`).
 */
export type CvSource = 'pooled' | 'weekday' | 'similar' | 'recent' | 'unknown';

export interface Variation {
  cv: number;
  source: CvSource;
  /** For a similar-stations forecast: a = the peers' mean pooled cv, b = the spread of their levels. */
  peers?: { a: number; b: number };
}

type ConfidenceParams = StatParams['confidence'];

/** Population standard deviation ÷ mean; null with fewer than `minValues` values or a mean of 0. */
function coefficientOfVariation(values: readonly number[], minValues: number): number | null {
  if (values.length < minValues) return null;
  const m = mean(values);
  if (!(m > 0)) return null;
  return Math.sqrt(mean(values.map((v) => (v - m) ** 2))) / m;
}

/** The litres of the given days that have sales, are not holidays and are not after `lastKnown`. */
function usableValues(
  series: Series,
  days: readonly string[],
  lastKnown: string,
  holidays: ReadonlySet<string>,
): number[] {
  return days.flatMap((d) => {
    const litres = series.get(d);
    return d <= lastKnown && !holidays.has(d) && litres !== undefined ? [litres] : [];
  });
}

/** The fallbacks of Eq. 8: the cv of the last 28 days (holidays left out), then `unknownCv`. */
function fallbackVariation(
  series: Series,
  lastKnown: string,
  holidays: ReadonlySet<string>,
  params: ConfidenceParams,
): Variation {
  const recentDays = daysEndingOn(lastKnown, params.fallbackDays);
  const recent = coefficientOfVariation(
    usableValues(series, recentDays, lastKnown, holidays),
    params.minValues,
  );
  if (recent !== null) return { cv: recent, source: 'recent' };
  return { cv: params.unknownCv, source: 'unknown' };
}

/**
 * Corrected Eq. 8: over the last 8 weeks up to `lastKnown`, holidays and days without sales left out, each
 * weekday with at least 2 values and a mean above 0 gives r = y ÷ (its mean) − 1 for each of its values;
 * cv = sqrt(Σ r² ÷ (N − W)), N the values used, W the weekdays used. Null when no weekday qualifies.
 */
export function pooledCv(
  series: Series,
  lastKnown: string,
  holidays: ReadonlySet<string>,
  params: ConfidenceParams,
): number | null {
  const days = daysEndingOn(lastKnown, 7 * params.cvWeeks);
  let squares = 0;
  let n = 0;
  let w = 0;
  for (let weekday = 0; weekday < 7; weekday++) {
    const values = usableValues(
      series,
      days.filter((_, i) => i % 7 === weekday),
      lastKnown,
      holidays,
    );
    const m = mean(values);
    if (values.length < params.minValues || !(m > 0)) continue;
    squares += values.reduce((sum, y) => sum + (y / m - 1) ** 2, 0);
    n += values.length;
    w += 1;
  }
  return w === 0 ? null : Math.sqrt(squares / (n - w));
}

/** One cv for the tank (corrected Eq. 8), or its fallbacks. */
export function tankVariation(
  series: Series,
  lastKnown: string,
  holidays: ReadonlySet<string>,
  params: ConfidenceParams,
): Variation {
  const cv = pooledCv(series, lastKnown, holidays, params);
  return cv === null
    ? fallbackVariation(series, lastKnown, holidays, params)
    : { cv, source: 'pooled' };
}

/**
 * The SDD's Eq. 8 (measured only): cv of the same weekday as `target` over the last 8 weeks, holidays
 * left out, or its fallbacks.
 */
export function sameWeekdayVariation(
  series: Series,
  target: string,
  lastKnown: string,
  holidays: ReadonlySet<string>,
  params: ConfidenceParams,
): Variation {
  const days = Array.from({ length: params.cvWeeks }, (_, i) => addDays(target, -7 * (i + 1)));
  const cv = coefficientOfVariation(
    usableValues(series, days, lastKnown, holidays),
    params.minValues,
  );
  return cv === null
    ? fallbackVariation(series, lastKnown, holidays, params)
    : { cv, source: 'weekday' };
}

/**
 * A similar-stations forecast: cv = sqrt(a² + b²). a = the mean of the peers' own pooled cv (each with its
 * fallbacks); b = the population standard deviation ÷ the mean of the peers' baseline levels scaled to
 * this tank's capacity, a level being the mean of a peer's weekday baselines over the 7 target days.
 * One peer: b = 0.
 */
export function similarVariation(
  peers: readonly SimilarStationSales[],
  capacityL: number,
  targets: readonly string[],
  lastKnown: string,
  holidays: ReadonlySet<string>,
  params: StatParams,
): Variation {
  const series = peers.map((p) => toSeries(p.sales));
  const a = mean(series.map((s) => tankVariation(s, lastKnown, holidays, params.confidence).cv));
  const levels = peers.flatMap((p, i) => {
    const baselines = targets.flatMap(
      (t) => weekdayBaseline(series[i]!, t, lastKnown, holidays, params.weekday)?.litres ?? [],
    );
    return baselines.length > 0 ? [(mean(baselines) * capacityL) / p.capacityL] : [];
  });
  const b = levels.length > 1 ? (coefficientOfVariation(levels, 2) ?? 0) : 0;
  return { cv: Math.sqrt(a * a + b * b), source: 'similar', peers: { a, b } };
}

/** The days of the last 28 up to the reference date with no sales record. */
export function gapDays(own: Series, referenceDate: string, params: ConfidenceParams): number {
  return daysEndingOn(referenceDate, params.gapWindowDays).filter((d) => !own.has(d)).length;
}

/** g of Eq. 9: the share of the last 28 days up to the reference date with no sales record. */
export function gapShare(own: Series, referenceDate: string, params: ConfidenceParams): number {
  return gapDays(own, referenceDate, params) / params.gapWindowDays;
}

export interface DayConfidenceInput {
  /** Horizon day d, 1 to 7. */
  day: number;
  cv: number;
  /** M: inputs missing that day (only weather can be). */
  missingInputs: number;
  /** g: share of missing sales days in the last 28. */
  gapShare: number;
  /** True for a similar-stations baseline: capped at 60% (FR-83). */
  similar: boolean;
}

/** Eq. 9: clamp(round(95 − 100·cv − 2(d − 1) − 12·M − 10·[g > 5%]), 0, 100), then the FR-83 cap. */
export function dayConfidence(x: DayConfidenceInput, params: ConfidenceParams): number {
  const raw =
    params.start -
    100 * x.cv -
    params.perDay * (x.day - 1) -
    params.perMissingInput * x.missingInputs -
    (x.gapShare > params.gapShareAbove ? params.gapPenalty : 0);
  const confidence = clamp(Math.round(raw), 0, 100);
  return x.similar ? capSimilarStationsConfidence(confidence) : confidence;
}

export interface Band {
  low: number;
  high: number;
}

/**
 * Corrected Eq. 10 and Eq. 11: sigma = cv × litres × sqrt(1 + 1/n) × (1 + growth·(d − 1)), with n the
 * values in the day's baseline (fc-stat-1.0.0: growth 0); band = [max(0, litres − 1.28·sigma),
 * litres + 1.28·sigma], each bound rounded to whole litres. With whole litres and sigma ≥ 0 this keeps
 * 0 ≤ low ≤ litres ≤ high.
 */
export function forecastBand(
  litres: number,
  cv: number,
  day: number,
  baselineValues: number,
  params: StatParams['band'],
): Band {
  const baselineTerm = params.baselineError ? Math.sqrt(1 + 1 / Math.max(1, baselineValues)) : 1;
  const spread = params.z * cv * litres * baselineTerm * (1 + params.growthPerDay * (day - 1));
  return { low: Math.max(0, Math.round(litres - spread)), high: Math.round(litres + spread) };
}

/** Eq. 12: the week's confidence is its lowest day; uncertain below 70% (BR-27). */
export function overallConfidence(daily: readonly number[]): {
  overallConfidence: number;
  uncertain: boolean;
} {
  const overall = Math.min(...daily);
  return { overallConfidence: overall, uncertain: isUncertain(overall) };
}

export interface NotesInput {
  /** Each day's confidence and missing inputs, day 1 first. */
  daily: readonly { confidence: number; missingInputs: readonly unknown[] }[];
  /** Each day's cv (Eq. 8), day 1 first. */
  cvs: readonly number[];
  gapDays: number;
  similar: boolean;
}

/**
 * Why the forecast is uncertain (P5-T4), every reason that applies, in UNCERTAIN_REASON_ORDER. When not
 * uncertain, none. When uncertain, at least one: without a similar baseline, missing weather or missing
 * sales days, a day under 70% is under 70% from cv and the horizon alone (Eq. 9), which is `variation`.
 */
export function confidenceNotes(x: NotesInput, params: ConfidenceParams): ConfidenceNotes {
  const low = x.daily.flatMap((d, i) => (isUncertain(d.confidence) ? [{ d, i }] : []));
  const fromCv = (i: number) =>
    clamp(
      Math.round(params.start - 100 * (x.cvs[i] ?? params.unknownCv) - params.perDay * i),
      0,
      100,
    );
  const applies: Record<UncertainReason, boolean> = {
    short_history: x.similar,
    missing_weather: low.some(({ d }) => d.missingInputs.length > 0),
    missing_sales_days: x.gapDays / params.gapWindowDays > params.gapShareAbove,
    variation: low.some(({ i }) => isUncertain(fromCv(i))),
  };
  return {
    reasons: low.length === 0 ? [] : UNCERTAIN_REASON_ORDER.filter((r) => applies[r]),
    variationPct: Math.round(100 * Math.max(0, ...x.cvs)),
    missingSalesDays: x.gapDays,
    missingWeatherDays: x.daily.filter((d) => d.missingInputs.length > 0).length,
  };
}
