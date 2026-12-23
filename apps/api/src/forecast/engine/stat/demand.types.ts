// The result of the demand part of ALG-01 (fc-stat-1.0.0), shared by demand.ts and demand-factors.ts.
import type { WeatherDay } from '@venzini/contracts';
import type { FactorResult, ForecastBaseline } from '../forecast-engine';
import type { Series, SimilarStationsUsed } from './sales-series';

export interface DemandMultipliers {
  season: number;
  weather: number;
  event: number;
  calendar: number;
  orders: number;
}

export interface DemandDay {
  /** Target day: referenceDate + 1 … + 7. */
  date: string;
  /** Equation 1: max(0, round(baseline × the multipliers)), whole litres. */
  litres: number;
  /** The weekday baseline of Equation 2 (unrounded). */
  baselineLitres: number;
  /** n: the number of values that baseline is the mean of (ALG-02 Eq. 10). */
  baselineValues: number;
  /** True when this day's baseline is the 28-day mean. */
  degraded: boolean;
  multipliers: DemandMultipliers;
  /** False when that factor used 1 because its input was missing on this day. */
  seasonAvailable: boolean;
  weather: WeatherDay;
}

export interface DemandForecast {
  modelVersion: string;
  daily: DemandDay[];
  baseline: ForecastBaseline;
  /** The sales series it was forecast from: own, or the scaled similar stations (ALG-02 measures its
   * variation). */
  series: Series;
  /** Which stations a short-history forecast was based on; null for an own baseline. */
  similar: SimilarStationsUsed | null;
  /** True when any day used the 28-day fallback. */
  degraded: boolean;
  /** Every engine factor once (FR-22), with its Equation 7 impact. */
  factors: FactorResult[];
}
