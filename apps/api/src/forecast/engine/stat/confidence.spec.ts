// ALG-02 (SDD 5.9.2) functions, with the SDD's worked example, the corrected Equations 8 and 10 worked by
// hand, and the limits: 69/70% (BR-27), 1 and 2 missing days of 28 (g > 5%), the 60% cap (FR-83), the
// clamp at 0, cv = 0 and zero litres.
import { describe, expect, it } from 'vitest';
import type { SimilarStationSales } from '../forecast-engine';
import {
  confidenceNotes,
  dayConfidence,
  forecastBand,
  gapShare,
  overallConfidence,
  pooledCv,
  sameWeekdayVariation,
  similarVariation,
  tankVariation,
  type DayConfidenceInput,
} from './confidence';
import { addDays } from '../../../data/dates';
import { daysEndingOn } from './days';
import { FC_STAT_1_0_0, type StatParams } from './fc-stat.params';

const C = FC_STAT_1_0_0.confidence;
const B = FC_STAT_1_0_0.band;
/** The SDD's Equation 10: no baseline term, 5% more a day (measured only, S0). */
const SDD_BAND: StatParams['band'] = { z: 1.28, growthPerDay: 0.05, baselineError: false };
const REF = '2026-11-02'; // a Monday
const DAY1 = '2026-11-03';
const NONE = new Set<string>();

const day = (over: Partial<DayConfidenceInput>): DayConfidenceInput => ({
  day: 1,
  cv: 0,
  missingInputs: 0,
  gapShare: 0,
  similar: false,
  ...over,
});

describe('dayConfidence (Eq. 9)', () => {
  it('gives the SDD example: cv 0.08 is 87% on day 1 and 75% on day 7', () => {
    expect(dayConfidence(day({ cv: 0.08 }), C)).toBe(87);
    expect(dayConfidence(day({ cv: 0.08, day: 7 }), C)).toBe(75);
  });

  it('takes 12 points for missing weather: day 5 of the SDD example is 67%', () => {
    expect(dayConfidence(day({ cv: 0.08, day: 5 }), C)).toBe(79);
    expect(dayConfidence(day({ cv: 0.08, day: 5, missingInputs: 1 }), C)).toBe(67);
  });

  it('takes 10 points only above 5% missing days: 1 of 28 no, 2 of 28 yes', () => {
    expect(dayConfidence(day({ gapShare: 1 / 28 }), C)).toBe(95);
    expect(dayConfidence(day({ gapShare: 2 / 28 }), C)).toBe(85);
  });

  it('starts at 95 with cv = 0', () => {
    expect(dayConfidence(day({}), C)).toBe(95);
  });

  it('is clamped at 0', () => {
    expect(dayConfidence(day({ cv: 1, day: 7, missingInputs: 1, gapShare: 1 }), C)).toBe(0);
  });

  it('caps a similar-stations day at 60 and leaves lower values alone', () => {
    expect(dayConfidence(day({ similar: true }), C)).toBe(60);
    expect(dayConfidence(day({ similar: true, cv: 0.4 }), C)).toBe(55);
  });
});

describe('overallConfidence (Eq. 12)', () => {
  it('is the lowest day and flags 69%, not 70%', () => {
    expect(overallConfidence([87, 70, 81])).toEqual({ overallConfidence: 70, uncertain: false });
    expect(overallConfidence([87, 69, 81])).toEqual({ overallConfidence: 69, uncertain: true });
  });
});

describe('forecastBand (corrected Eq. 10, Eq. 11)', () => {
  it('gives day 3 of 4,021 L at cv 0.08 with n = 4 as 3,561 to 4,481 L', () => {
    // sigma = 0.08 × 4,021 × sqrt(1.25) = 359.646; 1.28 × sigma = 460.347 → 3,560.653 and 4,481.347.
    expect(forecastBand(4021, 0.08, 3, 4, B)).toEqual({ low: 3561, high: 4481 });
  });

  it('does not grow with the horizon', () => {
    expect(forecastBand(4021, 0.08, 7, 4, B)).toEqual(forecastBand(4021, 0.08, 1, 4, B));
  });

  it('with the SDD Equation 10 gives the SDD example, 3,568 to 4,474 L', () => {
    // sigma = 0.08 × 4,021 × 1.10 = 353.848; 1.28 × sigma = 452.925.
    expect(forecastBand(4021, 0.08, 3, 4, SDD_BAND)).toEqual({ low: 3568, high: 4474 });
  });

  it('is a single point with cv = 0 and with zero litres', () => {
    expect(forecastBand(1000, 0, 4, 4, B)).toEqual({ low: 1000, high: 1000 });
    expect(forecastBand(0, 1, 7, 4, B)).toEqual({ low: 0, high: 0 });
  });

  it('never goes below 0', () => {
    // 1.28 × 1 × 100 × sqrt(1.25) = 143.1
    expect(forecastBand(100, 1, 7, 4, B)).toEqual({ low: 0, high: 243 });
  });
});

describe('pooledCv (corrected Eq. 8)', () => {
  it('pools the weekdays by hand, holidays out, weekdays with 1 value ignored', () => {
    const holiday = '2026-10-19'; // a Monday
    const series = new Map([
      // Mondays 900 and 1,100: mean 1,000, r = −0.1 and +0.1.
      [REF, 900],
      ['2026-10-26', 1100],
      [holiday, 3000], // a holiday: left out
      ['2026-09-07', 9999], // 8 weeks + 1 day back: outside the window
      // Tuesdays 800, 1,000 and 1,200: mean 1,000, r = −0.2, 0 and +0.2.
      ['2026-10-27', 800],
      ['2026-10-20', 1000],
      ['2026-10-13', 1200],
      ['2026-10-28', 5000], // the only Wednesday: ignored
      [DAY1, 5000], // after the reference date: ignored
    ]);
    // Σ r² = 0.01 + 0.01 + 0.04 + 0 + 0.04 = 0.10; N = 5 values, W = 2 weekdays; cv = sqrt(0.10 / 3).
    expect(pooledCv(series, REF, new Set([holiday]), C)).toBeCloseTo(Math.sqrt(0.1 / 3), 12);
  });

  it('ignores a weekday that sold nothing', () => {
    const series = new Map(daysEndingOn(REF, 56).map((d, i) => [d, i % 7 === 0 ? 0 : 1000]));
    expect(pooledCv(series, REF, NONE, C)).toBe(0);
  });

  it('is null without a weekday of 2 values with sales above 0', () => {
    expect(pooledCv(new Map(daysEndingOn(REF, 7).map((d) => [d, 1000])), REF, NONE, C)).toBeNull();
    expect(pooledCv(new Map(daysEndingOn(REF, 56).map((d) => [d, 0])), REF, NONE, C)).toBeNull();
  });
});

describe('tankVariation (fallbacks)', () => {
  it('uses the last 28 days when no weekday has 2 values', () => {
    const litres = [900, 1100, 900, 1100, 900, 1100, 1000];
    const series = new Map(daysEndingOn(REF, 7).map((d, i) => [d, litres[i]!]));
    const v = tankVariation(series, REF, NONE, C);
    expect(v.source).toBe('recent');
    expect(v.cv).toBeCloseTo(Math.sqrt((6 * 100 ** 2) / 7) / 1000, 12);
  });

  it('is unknownCv (1) for a tank that sold nothing', () => {
    const zeros = new Map(daysEndingOn(REF, 60).map((d) => [d, 0]));
    expect(tankVariation(zeros, REF, NONE, C)).toEqual({ cv: 1, source: 'unknown' });
    expect(tankVariation(new Map(), REF, NONE, C)).toEqual({ cv: 1, source: 'unknown' });
  });
});

describe('sameWeekdayVariation (the SDD Eq. 8, measured only)', () => {
  it('uses the population standard deviation of the same weekday over 8 weeks', () => {
    const litres = [920, 1080, 920, 1080, 920, 1080, 920, 1080];
    const series = new Map(litres.map((l, i) => [addDays(DAY1, -7 * (i + 1)), l]));
    const v = sameWeekdayVariation(series, DAY1, REF, NONE, C);
    expect(v.source).toBe('weekday');
    expect(v.cv).toBeCloseTo(0.08, 12);
  });
});

describe('similarVariation', () => {
  const TARGETS = daysEndingOn(addDays(REF, 7), 7);
  const peer = (id: string, litres: number, capacityL: number): SimilarStationSales => ({
    stationId: id,
    capacityL,
    sameRegion: true,
    sales: daysEndingOn(REF, 56).map((date) => ({ date, litres })),
  });
  const weekly = (low: number, high: number): SimilarStationSales => ({
    ...peer('ST015', 0, 20_000),
    sales: daysEndingOn(REF, 56).map((date, i) => ({ date, litres: i < 28 ? low : high })),
  });

  it('with one peer is its own pooled cv (b = 0)', () => {
    // 4 weeks at 900 and 4 at 1,100 on each weekday: Σ r² = 56 × 0.01; cv = sqrt(0.56 / 49).
    const v = similarVariation([weekly(900, 1100)], 20_000, TARGETS, REF, NONE, FC_STAT_1_0_0);
    expect(v.peers?.b).toBe(0);
    expect(v.cv).toBeCloseTo(Math.sqrt(0.56 / 49), 12);
  });

  it('adds the spread of the scaled peer levels: sqrt(a² + b²)', () => {
    const steady = [peer('ST009', 1000, 20_000), peer('ST010', 2000, 20_000)];
    // a = 0; levels 1,000 and 2,000: mean 1,500, population sd 500, b = 1/3.
    const v = similarVariation(steady, 20_000, TARGETS, REF, NONE, FC_STAT_1_0_0);
    expect(v.peers).toEqual({ a: 0, b: expect.closeTo(1 / 3, 12) as number });
    expect(v.cv).toBeCloseTo(1 / 3, 12);
    // The same peers, the second twice as big: both scale to 1,000 L, so b = 0.
    const scaled = [peer('ST009', 1000, 20_000), peer('ST010', 2000, 40_000)];
    expect(similarVariation(scaled, 20_000, TARGETS, REF, NONE, FC_STAT_1_0_0).cv).toBe(0);
  });

  it('combines both parts', () => {
    const peers = [weekly(900, 1100), { ...weekly(1800, 2200), stationId: 'ST016' }];
    const v = similarVariation(peers, 20_000, TARGETS, REF, NONE, FC_STAT_1_0_0);
    const a = Math.sqrt(0.56 / 49);
    expect(v.cv).toBeCloseTo(Math.sqrt(a * a + (1 / 3) ** 2), 12);
  });
});

describe('gapShare (g of Eq. 9)', () => {
  const full = () => new Map(daysEndingOn(REF, 28).map((d) => [d, 1000]));

  it('counts the days of the last 28 without a sales record', () => {
    const one = full();
    one.delete('2026-10-20');
    const two = full();
    two.delete('2026-10-06'); // the oldest day of the window
    two.delete(REF);
    expect(gapShare(full(), REF, C)).toBe(0);
    expect(gapShare(one, REF, C)).toBe(1 / 28);
    expect(gapShare(two, REF, C)).toBe(2 / 28);
  });

  it('ignores days before the window', () => {
    const series = full();
    series.delete('2026-10-05');
    expect(gapShare(series, REF, C)).toBe(0);
  });
});

describe('confidenceNotes (P5-T4 uncertain reasons)', () => {
  const p = FC_STAT_1_0_0.confidence;
  /** 7 days at the given confidences; `missing` days have no weather. */
  const days = (confidences: number[], missing: number[] = []) =>
    confidences.map((confidence, i) => ({
      confidence,
      missingInputs: missing.includes(i) ? ['weather'] : [],
    }));
  const notes = (
    confidences: number[],
    over: { cv?: number; missing?: number[]; gapDays?: number; similar?: boolean } = {},
  ) =>
    confidenceNotes(
      {
        daily: days(confidences, over.missing),
        cvs: confidences.map(() => over.cv ?? 0.1),
        gapDays: over.gapDays ?? 0,
        similar: over.similar ?? false,
      },
      p,
    );

  it('no reason when no day is under 70%, whatever the inputs', () => {
    expect(notes([85, 83, 81, 79, 77, 75, 73], { missing: [6], gapDays: 5 })).toEqual({
      reasons: [],
      variationPct: 10,
      missingSalesDays: 5,
      missingWeatherDays: 1,
    });
  });

  it('variation: a day under 70% from cv and the horizon alone (95 − 100·cv − 2(d − 1))', () => {
    // cv 0.15: day 7 is 95 − 15 − 12 = 68.
    expect(notes([80, 78, 76, 74, 72, 70, 68], { cv: 0.15 }).reasons).toEqual(['variation']);
    // cv 0.13: day 7 is 70 from cv alone; 58 only because of its missing weather.
    expect(notes([82, 80, 78, 76, 74, 72, 58], { cv: 0.13, missing: [6] }).reasons).toEqual([
      'missing_weather',
    ]);
  });

  it('missing sales days: more than 5% of 28 (2 days are 7.1%, 1 day is 3.6%)', () => {
    const low = [75, 73, 71, 69, 67, 65, 63];
    expect(notes(low, { cv: 0.1, gapDays: 2 }).reasons).toEqual(['missing_sales_days']);
    expect(
      notes([85, 83, 81, 79, 77, 75, 63], { cv: 0.1, gapDays: 1, missing: [6] }).reasons,
    ).toEqual(['missing_weather']);
  });

  it('every reason that applies, in the fixed order', () => {
    expect(
      notes([50, 48, 46, 44, 42, 40, 38], { cv: 0.3, missing: [0], gapDays: 20, similar: true })
        .reasons,
    ).toEqual(['short_history', 'missing_weather', 'missing_sales_days', 'variation']);
  });
});
