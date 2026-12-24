import { describe, expect, it } from 'vitest';
import { weekdayBaseline } from './baseline';
import { FC_STAT_1_0_0 } from './fc-stat.params';

const P = FC_STAT_1_0_0.weekday;
const NONE = new Set<string>();
const series = (entries: Record<string, number>) => new Map(Object.entries(entries));

// Target Monday 09 Nov 2026; the same weekday 1–4 weeks earlier: 02 Nov, 26 Oct, 19 Oct, 12 Oct.
describe('weekdayBaseline (ALG-01 Equation 2)', () => {
  it('averages the same weekday over the last 4 weeks (SDD example: 4,175 L)', () => {
    const s = series({
      '2026-11-02': 4200,
      '2026-10-26': 4000,
      '2026-10-19': 4400,
      '2026-10-12': 4100,
    });
    expect(weekdayBaseline(s, '2026-11-09', '2026-11-08', NONE, P)).toEqual({
      litres: 4175,
      degraded: false,
      days: ['2026-11-02', '2026-10-26', '2026-10-19', '2026-10-12'],
    });
  });

  it('uses 2 values (n = 2 is enough)', () => {
    const s = series({ '2026-11-02': 4200, '2026-10-12': 4100, '2026-11-01': 1 });
    expect(weekdayBaseline(s, '2026-11-09', '2026-11-08', NONE, P)).toMatchObject({
      litres: 4150,
      degraded: false,
    });
  });

  it('falls back to the 28-day mean with 1 value, marked degraded', () => {
    const s = series({
      '2026-11-02': 4200,
      '2026-11-01': 3000,
      '2026-10-13': 1800,
      '2026-10-11': 9,
    });
    const b = weekdayBaseline(s, '2026-11-09', '2026-11-08', NONE, P);
    expect(b).toMatchObject({ litres: 3000, degraded: true });
    expect(b?.days).toEqual(['2026-10-13', '2026-11-01', '2026-11-02']); // 11 Oct is 29 days back
  });

  it('ignores days after the last known day and days older than 28 days in the fallback', () => {
    const s = series({ '2026-11-09': 99_999, '2026-10-11': 500, '2026-10-10': 99_999 });
    expect(weekdayBaseline(s, '2026-11-09', '2026-11-07', NONE, P)).toMatchObject({
      litres: 500,
      degraded: true,
    });
  });

  it('leaves excluded days (holidays) out of the average and of the fallback', () => {
    const s = series({
      '2026-11-02': 4200,
      '2026-10-26': 4000,
      '2026-10-19': 1000,
      '2026-10-12': 4100,
    });
    const holidays = new Set(['2026-10-19']);
    expect(weekdayBaseline(s, '2026-11-09', '2026-11-08', holidays, P)?.litres).toBe(4100);
    const fallback = weekdayBaseline(
      s,
      '2026-11-09',
      '2026-11-08',
      new Set(['2026-11-02', '2026-10-26', '2026-10-12']),
      P,
    );
    expect(fallback).toMatchObject({ litres: 1000, degraded: true, days: ['2026-10-19'] });
  });

  it('is null when no day has sales', () => {
    expect(weekdayBaseline(new Map(), '2026-11-09', '2026-11-08', NONE, P)).toBeNull();
  });
});
