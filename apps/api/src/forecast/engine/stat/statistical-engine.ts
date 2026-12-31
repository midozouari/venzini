// The Phase 5 ForecastEngine (MOD-FC, SDD 5.9.1 and 5.9.2), "the formula": fc-stat-1.0.0 = the ALG-01 demand forecast
// (demand.ts) with the ALG-02 confidence, band and uncertain flag (confidence.ts). Pure: no NestJS here;
// ForecastModule binds it to FORECAST_ENGINE. Same input, same output (NFR-13).
import type {
  ForecastDayResult,
  ForecastEngine,
  ForecastInput,
  ForecastResult,
  MissingInput,
} from '../forecast-engine';
import {
  confidenceNotes,
  dayConfidence,
  forecastBand,
  gapDays,
  gapShare,
  overallConfidence,
  sameWeekdayVariation,
  similarVariation,
  tankVariation,
  type Variation,
} from './confidence';
import { forecastDemand } from './demand';
import type { DemandForecast } from './demand.types';
import { holidayDays } from './factors';
import { FC_STAT_1_0_0, type StatParams } from './fc-stat.params';
import { toSeries } from './sales-series';

/** The result with what it was computed from (for the backtest and the tests). */
export interface StatisticalForecast {
  result: ForecastResult;
  demand: DemandForecast;
  /** g of Eq. 9, from the station's own days. */
  gapShare: number;
  /** Eq. 8 for each day, day 1 first (one value for the whole week with the pooled cv). */
  variation: Variation[];
}

/**
 * fc-stat-1.0.0 for one tank (other parameters only in the backtest). Throws NoUsableSalesError when no
 * station has usable sales.
 */
export function statisticalForecast(
  input: ForecastInput,
  params: StatParams = FC_STAT_1_0_0,
): StatisticalForecast {
  return withConfidence(input, forecastDemand(input, params), params);
}

/** ALG-02 on a demand forecast: confidence, band and flag. g always comes from the own days. */
export function withConfidence(
  input: ForecastInput,
  demand: DemandForecast,
  params: StatParams,
): StatisticalForecast {
  const own = toSeries(input.sales);
  const g = gapShare(own, input.referenceDate, params.confidence);
  const similar = demand.baseline === 'similar_stations';
  const variations = dailyVariation(input, demand, params);
  const daily = demand.daily.map((d, i): ForecastDayResult => {
    const cv = variations[i]?.cv ?? params.confidence.unknownCv;
    const missingInputs: MissingInput[] = d.weather.available ? [] : ['weather'];
    const confidence = dayConfidence(
      { day: i + 1, cv, missingInputs: missingInputs.length, gapShare: g, similar },
      params.confidence,
    );
    const band = forecastBand(d.litres, cv, i + 1, d.baselineValues, params.band);
    return {
      date: d.date,
      litres: d.litres,
      confidence,
      bandLow: band.low,
      bandHigh: band.high,
      missingInputs,
    };
  });
  return {
    result: {
      modelVersion: demand.modelVersion,
      daily,
      ...overallConfidence(daily.map((d) => d.confidence)),
      baseline: demand.baseline,
      degraded: demand.degraded,
      factors: demand.factors,
      confidenceNotes: confidenceNotes(
        {
          daily,
          cvs: daily.map((_, i) => variations[i]?.cv ?? params.confidence.unknownCv),
          gapDays: gapDays(own, input.referenceDate, params.confidence),
          similar,
        },
        params.confidence,
      ),
    },
    demand,
    gapShare: g,
    variation: variations,
  };
}

/**
 * Eq. 8 for each day. Pooled (fc-stat-1.0.0): one cv for the week, from the own series, or for a
 * similar-stations forecast from the peers used. Same weekday (the SDD): one cv per day from the series
 * the litres came from. Holidays are left out either way.
 */
function dailyVariation(
  input: ForecastInput,
  demand: DemandForecast,
  params: StatParams,
): Variation[] {
  const holidays = holidayDays(input.calendar);
  const ref = input.referenceDate;
  const dates = demand.daily.map((d) => d.date);
  if (params.confidence.cvMethod === 'same_weekday') {
    return dates.map((t) =>
      sameWeekdayVariation(demand.series, t, ref, holidays, params.confidence),
    );
  }
  const used = new Set(demand.similar?.stationIds ?? []);
  const v = demand.similar
    ? similarVariation(
        input.similarStations.filter((p) => used.has(p.stationId)),
        input.capacityL,
        dates,
        ref,
        holidays,
        params,
      )
    : tankVariation(demand.series, ref, holidays, params.confidence);
  return dates.map(() => v);
}

export class StatisticalForecastEngine implements ForecastEngine {
  readonly modelVersion = FC_STAT_1_0_0.version;
  readonly resultVersions = [FC_STAT_1_0_0.version];
  readonly historyDays = FC_STAT_1_0_0.historyDays;
  readonly pastFactorDays = 0;
  readonly calendarDaysAhead = 0;

  forecast(input: ForecastInput): Promise<ForecastResult> {
    // A thrown NoUsableSalesError becomes a rejected promise.
    return new Promise((resolve) => resolve(statisticalForecast(input).result));
  }
}
