import { describe, expect, it } from 'vitest';
import { FC_STAT_1_0_0 } from './fc-stat.params';

// The constants are part of the model (AI-18): if this test fails because a value changed, the change
// needs a new model version, not a new expected value here.
describe('fc-stat-1.0.0 parameters', () => {
  it('are pinned to the version', () => {
    expect(FC_STAT_1_0_0).toEqual({
      version: 'fc-stat-1.0.0',
      historyDays: 393,
      weekday: { weeks: 4, minValues: 2, fallbackDays: 28 },
      season: { windowDays: 365, min: 0.8, max: 1.25, denominator: 'reference_month' },
      weather: { hotFromC: 30, hot: 1.04, rain: 0.95 },
      holiday: {
        mode: 'estimated',
        fixed: 1.1,
        windowDays: 365,
        min: 0.8,
        max: 1.25,
        minHolidays: 5,
        excludeFromBaseline: true,
      },
      confidence: {
        cvMethod: 'pooled',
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
      },
      band: { z: 1.28, growthPerDay: 0, baselineError: true },
    });
  });

  it('cannot be changed at run time', () => {
    expect(Object.isFrozen(FC_STAT_1_0_0)).toBe(true);
    expect(Object.isFrozen(FC_STAT_1_0_0.holiday)).toBe(true);
    expect(Object.isFrozen(FC_STAT_1_0_0.confidence)).toBe(true);
    expect(Object.isFrozen(FC_STAT_1_0_0.band)).toBe(true);
    expect(FC_STAT_1_0_0.version.length).toBeLessThanOrEqual(20); // TBL-17 varchar(20)
  });
});
