// ForecastEngine (MOD-FC, ALG-01 and ALG-02, SDD 5.9.1 and 5.9.2): the interface every forecasting engine
// implements: the statistical one of Phase 5 (stat/) and the one of Phase 9 that chooses, for each tank, between
// it and a model trained in Python (auto/, ml/). Bound to the token FORECAST_ENGINE (forecast.tokens.ts).
//
// Pure (SDD Appendix B, ADR-02): an engine imports no NestJS or Prisma and reads no clock, environment or
// random source (engine-purity.spec.ts). Everything it uses comes in through ForecastInput; the same input
// always gives the same result (NFR-13).
import type { FactorName, LocalEvent, WeatherCondition, WeatherDay } from '@venzini/contracts';
import type { z } from 'zod';
import type { CalendarEntry, SalesDay } from '../../data/data.types';

/**
 * The sales of one other active station with a tank of the same fuel, with its tank capacity (FR-83).
 * Same-region stations are used first; the others only when no same-region station has usable sales.
 */
export interface SimilarStationSales {
  stationId: string;
  capacityL: number;
  /** True when the station is in the forecast station's region. */
  sameRegion: boolean;
  sales: readonly SalesDay[];
}

/** Litres delivered to this tank on one day by an approved plan (previous orders, FR-19, D-28). */
export interface DeliveryDay {
  date: string;
  litres: number;
}

/** What the engine forecasts from. Dates are local days "YYYY-MM-DD". */
export interface ForecastInput {
  stationId: string;
  fuelTypeId: string;
  /**
   * The last day of known sales. Day 1 is the next day (FR-18). The caller chooses it (by default the
   * latest sales date, ReferenceDataRepository.latestSalesDate()); the engine never reads a clock.
   */
  referenceDate: string;
  /** The station's own tank capacity in litres: scales the similar-stations baseline (FR-83). */
  capacityL: number;
  /**
   * Own daily sales from referenceDate − historyDays + 1 to referenceDate, in date order. A day absent here
   * has no sales record (a gap); fewer than 14 days in the last 28 means a short history (FR-83).
   */
  sales: readonly SalesDay[];
  /**
   * The same fuel at the other active stations of the network, over the same days, each marked
   * `sameRegion` (FR-83). Only read when the station has a short history.
   */
  similarStations: readonly SimilarStationSales[];
  /**
   * Exactly one entry for each of the 7 target days, in date order. Missing weather is explicit:
   * `available: false` (ERR-AI-02). Only weather can be missing.
   */
  weather: readonly WeatherDay[];
  /**
   * The region's events on the target days. A day without an entry had no event ("nothing that day"),
   * never "missing data".
   */
  events: readonly LocalEvent[];
  /**
   * The weather and events of the region on the past days, up to referenceDate: as many days as the engine
   * asks for (`pastFactorDays`), none for the formula. One weather entry for each day; a missing day is
   * explicit, as in `weather`.
   */
  pastWeather: readonly WeatherDay[];
  pastEvents: readonly LocalEvent[];
  /**
   * Calendar entries (holidays, Ramadan) from the first history day to the last target day, plus the
   * engine's `calendarDaysAhead`. A day without an entry is an ordinary day ("nothing that day"), never
   * "missing data".
   */
  calendar: readonly CalendarEntry[];
  /**
   * Past approved deliveries of this tank, from referenceDate − 27 to referenceDate. Phase 5 keeps the
   * orders factor neutral (factor 1, not available, no confidence penalty): docs/sdd-deviations.md, P5-T1.
   */
  pastDeliveries: readonly DeliveryDay[];
}

/** An input missing on a forecast day, which lowers that day's confidence (ALG-02 Eq. 9, AI-20). */
export type MissingInput = 'weather';

/** One forecast day (TBL-17 daily_values, API-10 daily). */
export interface ForecastDayResult {
  /** Target day: referenceDate + 1 … + 7. */
  date: string;
  /** Whole litres, ≥ 0 (FR-18). */
  litres: number;
  /** Whole percent, 0 to 100 (FR-21). */
  confidence: number;
  /** The 80% band, whole litres: 0 ≤ bandLow ≤ litres ≤ bandHigh (ALG-02 Eq. 11). */
  bandLow: number;
  bandHigh: number;
  /** Inputs missing on this day; empty when none. Feeds TPL-FC-08. */
  missingInputs: readonly MissingInput[];
}

/** The factors an engine reports. `current_tank_level` is not one: ForecastModule adds it (TPL-FC-07). */
export type EngineFactorName = Exclude<z.infer<typeof FactorName>, 'current_tank_level'>;

interface FactorBase<F extends EngineFactorName> {
  factor: F;
  /** Signed average effect over the 7 days, in % (ALG-01 Eq. 7). 0 when the factor has no effect. */
  impactPct: number;
  /**
   * False when the factor could not be used (missing weather on some day, orders in Phase 5, a holiday
   * of the week whose effect cannot be estimated).
   */
  available: boolean;
}

/**
 * One factor with the values its fixed sentence needs (ALG-08, TPL-FC-01 to 06). The engine gives numbers
 * and dates only; ForecastModule fills the template. No text is generated. `byModel` marks the factors of
 * the trained model, whose sentences are others: it knows the temperature but not the rain, and the time
 * of the year but no monthly index (TPL-FC-31 to 38).
 */
export type FactorResult =
  /**
   * TPL-FC-01, 12 to 14: the day-1 baseline and the weekday it describes (the weekday of `day`);
   * `degraded` when that baseline is the 28-day mean instead (ALG-01).
   */
  | (FactorBase<'recent_sales'> & { averageLitres: number; day: string; degraded: boolean })
  /**
   * TPL-FC-02, 15 to 18: month (1–12) of day 1 and its monthly index against the yearly average, in %.
   * `change`: the first target month other than the reference month, which the week's multipliers move
   * to, with its usual difference from the reference month in whole % (TPL-FC-16); null when every
   * target day is in the reference month (no change applied).
   */
  | (FactorBase<'seasonality'> & {
      month: number;
      indexPct: number;
      change: { month: number; refMonth: number; usualPct: number } | null;
    })
  /** TPL-FC-03: the day where weather moves demand most (null when none does); days without weather. */
  | (FactorBase<'weather'> & {
      strongest: {
        date: string;
        condition: WeatherCondition;
        tempC: number;
        effectPct: number;
      } | null;
      missingDays: number;
    })
  /** TPL-FC-31, 32: the time of the year, against the average of the twelve months. */
  | (FactorBase<'seasonality'> & { byModel: true })
  /**
   * TPL-FC-33 to 36: the day whose temperature moves the forecast most (null when none does); target days
   * without weather; `pastMissing` when a day of the last 28 has no temperature, so none can be used.
   */
  | (FactorBase<'weather'> & {
      byModel: true;
      strongest: { date: string; tempC: number; effectPct: number } | null;
      missingDays: number;
      pastMissing: boolean;
    })
  /** TPL-FC-05, 37, 38: the first holiday of the week and its effect on that day. */
  | (FactorBase<'calendar'> & {
      byModel: true;
      holiday: { date: string; name: string; effectPct: number } | null;
    })
  /** TPL-FC-04: the first event of the week, null when there is none. */
  | (FactorBase<'local_events'> & {
      event: { date: string; name: string; impactPct: number } | null;
    })
  /** TPL-FC-05: the first holiday of the week, null when there is none. */
  | (FactorBase<'calendar'> & { holiday: { date: string; name: string; effectPct: number } | null })
  /** TPL-FC-06: deliveries vs sales over the last 28 days, in %; null while the factor is neutral. */
  | (FactorBase<'previous_orders'> & { ratioPct: number | null });

/**
 * Why a forecast is uncertain (BR-27), in the order the API names them (P5-T4): a similar-stations
 * baseline (capped at 60%); missing weather on a day under 70%; more than 5% of the last 28 days without
 * sales (Eq. 9); a day under 70% from the variation of sales and the horizon alone.
 */
export type UncertainReason =
  'short_history' | 'missing_weather' | 'missing_sales_days' | 'variation';

export const UNCERTAIN_REASON_ORDER: readonly UncertainReason[] = [
  'short_history',
  'missing_weather',
  'missing_sales_days',
  'variation',
];

/** What the uncertain sentence needs (TPL-FC-08 to 11). */
export interface ConfidenceNotes {
  /** Every reason that applies, in UNCERTAIN_REASON_ORDER; empty exactly when not uncertain. */
  reasons: readonly UncertainReason[];
  /** The largest daily cv of the week, in whole % (TPL-FC-11). */
  variationPct: number;
  /** Days of the 28 up to the reference date without a sales record (TPL-FC-10). */
  missingSalesDays: number;
  /** Target days without weather (TPL-FC-08). */
  missingWeatherDays: number;
}

/** Where the baseline came from (TBL-17 forecast_baseline, FR-83). */
export type ForecastBaseline = 'own' | 'similar_stations';

/**
 * The engine's result (TBL-17, API-10). Confidence and band are part of it, so a later model can supply
 * its own. Rules every engine must keep (BR-27, FR-21, FR-83) are checked by testing/forecast-engine-rules.ts.
 */
export interface ForecastResult {
  /** The version really used, stored with every forecast (AI-18, TBL-17 varchar(20)). */
  modelVersion: string;
  /** Exactly 7 days, day 1 first (FR-18). */
  daily: readonly ForecastDayResult[];
  /** The lowest daily confidence (FR-21, ALG-02 Eq. 12). */
  overallConfidence: number;
  /** overallConfidence < 70 (BR-27, isUncertain). */
  uncertain: boolean;
  /** similar_stations when the station has a short history (FR-83); confidence then capped at 60%. */
  baseline: ForecastBaseline;
  /** True when a same-weekday baseline had fewer than 2 values and the 28-day mean was used (ALG-01). */
  degraded: boolean;
  /** Each engine factor at most once, in any order; ForecastModule sorts them by |impact| (Eq. 7). */
  factors: readonly FactorResult[];
  /** Why the forecast is uncertain, and the values its sentence needs. */
  confidenceNotes: ConfidenceNotes;
}

export interface ForecastEngine {
  /** The engine's version, stored with every plan, e.g. "fc-auto-1.0.0". */
  readonly modelVersion: string;
  /** The versions its results can carry: its own, or those of the forecasts it chooses between. */
  readonly resultVersions: readonly string[];
  /** How many days of history, up to the reference date, the engine reads (sales, calendar). */
  readonly historyDays: number;
  /** How many past days of weather and events, up to the reference date, the engine reads. */
  readonly pastFactorDays: number;
  /** How many days of calendar after the last target day the engine reads (a holiday just after the week). */
  readonly calendarDaysAhead: number;
  /** A Promise, so a trained model can be loaded or called later without changing the interface. */
  forecast(input: ForecastInput): Promise<ForecastResult>;
}
