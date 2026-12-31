// The constants of the statistical forecast fc-stat-1.0.0 (ALG-01 and ALG-02, SDD 5.9.1 and 5.9.2). They are
// part of the model: changing any value means a new model version (AI-18); fc-stat.params.spec.ts pins them to
// the version. The values "measured only" are the SDD's variants, which the backtest compares: they stay here
// because each is one branch in the middle of an equation.
// The equation values come from the author's Word source of the final SDD, because the final SDD PDF
// shows the equations as blank space (docs/sdd-deviations.md, P5-T2).

export interface StatParams {
  /** Stored with every forecast (AI-18, TBL-17 varchar(20)). */
  readonly version: string;
  /** Days of sales read up to the reference date: a year for Eq. 3 and the holiday factor, plus 28 days
   * so the oldest holiday of that year still has its 4 weeks of baseline. */
  readonly historyDays: number;
  /** Eq. 2: same-weekday values over the last `weeks` weeks; at least `minValues` of them, else the mean
   * of the last `fallbackDays` days (degraded). */
  readonly weekday: {
    readonly weeks: number;
    readonly minValues: number;
    readonly fallbackDays: number;
  };
  /** Eq. 3: monthly indexes over `windowDays` days; the ratio is clamped to [min, max]. `denominator`
   * is `reference_month` (the SDD) or `baseline_days` (the months of the baseline days, measured only). */
  readonly season: {
    readonly windowDays: number;
    readonly min: number;
    readonly max: number;
    readonly denominator: 'reference_month' | 'baseline_days';
  };
  /** The weather table: ≥ hotFromC → hot, rain → rain, both multiply, otherwise 1. */
  readonly weather: { readonly hotFromC: number; readonly hot: number; readonly rain: number };
  /**
   * Holidays (`holiday: true` calendar rows). `estimated`: the station's own ratio of holiday sales to
   * their weekday baselines over the last `windowDays` days, clamped to [min, max], 1 (not available)
   * with fewer than `minHolidays` usable holidays. `fixed`: `fixed` on every holiday (the SDD draft).
   * `excludeFromBaseline` leaves holidays out of Eq. 2 and its 28-day fallback.
   */
  readonly holiday: {
    readonly mode: 'estimated' | 'fixed';
    readonly fixed: number;
    readonly windowDays: number;
    readonly min: number;
    readonly max: number;
    readonly minHolidays: number;
    readonly excludeFromBaseline: boolean;
  };
  /**
   * ALG-02 Eq. 8 and 9 (docs/sdd-deviations.md, P5-T3). `pooled` (fc-stat-1.0.0): one cv per tank over the
   * last `cvWeeks` weeks, holidays left out: for each weekday with at least `minValues` values and a mean
   * above 0, r = y ÷ that weekday's mean − 1; cv = sqrt(Σ r² ÷ (N − W)). `same_weekday` (the SDD, measured
   * only): one cv per day, the population standard deviation ÷ the mean of that weekday over `cvWeeks`
   * weeks. Either way, when it cannot be computed, the cv of the last `fallbackDays` days, then `unknownCv`.
   * Confidence = `start` − 100·cv − `perDay`·(d − 1) − `perMissingInput`·M − `gapPenalty` when more than
   * `gapShareAbove` of the last `gapWindowDays` days have no sales. The 60% cap (FR-83) and the 70%
   * threshold (BR-27) are SRS rules in @venzini/contracts.
   */
  readonly confidence: {
    readonly cvMethod: 'pooled' | 'same_weekday';
    readonly cvWeeks: number;
    readonly minValues: number;
    readonly fallbackDays: number;
    readonly unknownCv: number;
    readonly start: number;
    readonly perDay: number;
    readonly perMissingInput: number;
    readonly gapWindowDays: number;
    readonly gapShareAbove: number;
    readonly gapPenalty: number;
  };
  /**
   * ALG-02 Eq. 10 and 11: sigma = cv × litres × sqrt(1 + 1/n) (when `baselineError`; n = the values in
   * that day's baseline) × (1 + `growthPerDay`·(d − 1)); band = litres ± `z`·sigma. fc-stat-1.0.0: with the
   * baseline term, no growth per day. The SDD: no baseline term, 5% a day (measured only).
   */
  readonly band: {
    readonly z: number;
    readonly growthPerDay: number;
    readonly baselineError: boolean;
  };
}

/** The Phase 5 statistical forecast. */
export const FC_STAT_1_0_0: StatParams = Object.freeze({
  version: 'fc-stat-1.0.0',
  historyDays: 393,
  weekday: Object.freeze({ weeks: 4, minValues: 2, fallbackDays: 28 }),
  season: Object.freeze({
    windowDays: 365,
    min: 0.8,
    max: 1.25,
    denominator: 'reference_month' as const,
  }),
  weather: Object.freeze({ hotFromC: 30, hot: 1.04, rain: 0.95 }),
  holiday: Object.freeze({
    mode: 'estimated' as const,
    fixed: 1.1,
    windowDays: 365,
    min: 0.8,
    max: 1.25,
    minHolidays: 5,
    excludeFromBaseline: true,
  }),
  confidence: Object.freeze({
    cvMethod: 'pooled' as const,
    cvWeeks: 8,
    minValues: 2,
    fallbackDays: 28,
    unknownCv: 1,
    start: 95,
    perDay: 2,
    perMissingInput: 12,
    gapWindowDays: 28,
    gapShareAbove: 0.05,
    gapPenalty: 10,
  }),
  band: Object.freeze({ z: 1.28, growthPerDay: 0, baselineError: true }),
});
