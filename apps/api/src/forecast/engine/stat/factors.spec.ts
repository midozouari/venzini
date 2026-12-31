import type { WeatherDay } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { dailySales } from '../../../testing/forecast-input';
import { addDays } from '../../../data/dates';
import { monthOf } from './days';
import { FC_STAT_1_0_0, type StatParams } from './fc-stat.params';
import {
  eventFactor,
  holidayDays,
  holidayFactor,
  impactPct,
  monthlyIndexes,
  ordersFactor,
  seasonFactor,
  weatherFactor,
} from './factors';
import { toSeries } from './sales-series';

const REF = '2026-11-02';
const S = FC_STAT_1_0_0.season;
const weather = (temp_c: number, condition: 'sunny' | 'cloudy' | 'rain'): WeatherDay => ({
  date: '2026-11-03',
  available: true,
  temp_c,
  condition,
});

describe('weatherFactor (parameter table)', () => {
  it('uses ≥ 30 °C → 1.04, rain → 0.95, both multiplied, otherwise 1', () => {
    const P = FC_STAT_1_0_0.weather;
    expect(weatherFactor(weather(29.9, 'sunny'), P)).toEqual({ value: 1, available: true });
    expect(weatherFactor(weather(30, 'cloudy'), P)).toEqual({ value: 1.04, available: true });
    expect(weatherFactor(weather(18, 'rain'), P)).toEqual({ value: 0.95, available: true });
    expect(weatherFactor(weather(31, 'rain'), P).value).toBeCloseTo(0.988, 10);
  });

  it('is 1 and not available when the weather is missing (ERR-AI-02)', () => {
    const missing: WeatherDay = {
      date: '2026-11-06',
      available: false,
      code: 'ERR-AI-02',
      input: 'weather',
    };
    expect(weatherFactor(missing, FC_STAT_1_0_0.weather)).toEqual({ value: 1, available: false });
  });
});

describe('eventFactor (Equation 4)', () => {
  it('adds the impact percentages of the day', () => {
    expect(eventFactor([])).toBe(1);
    expect(eventFactor([{ date: '2026-11-05', name: 'A football match', impact_pct: 8 }])).toBe(
      1.08,
    );
    expect(
      eventFactor([
        { date: '2026-11-05', name: 'A', impact_pct: 8 },
        { date: '2026-11-05', name: 'B', impact_pct: -10 },
      ]),
    ).toBeCloseTo(0.98, 10);
  });
});

describe('monthlyIndexes and seasonFactor (Equation 3)', () => {
  // October sells 1,000 L a day, November 1,300 L, every other month 1,000 L.
  const sales = dailySales(addDays(REF, -392), REF, (d) => (monthOf(d) === 11 ? 1300 : 1000));
  const idx = monthlyIndexes(toSeries(sales), REF, S);

  it('divides each month by the yearly average', () => {
    const yearly = (1000 * (365 - 30) + 1300 * 30) / 365; // 03–30 Nov 2025 and 01–02 Nov 2026
    expect(idx?.get(11)).toBeCloseTo(1300 / yearly, 10);
    expect(idx?.get(10)).toBeCloseTo(1000 / yearly, 10);
  });

  it('is the clamped ratio of the target and reference months', () => {
    expect(seasonFactor(idx, 11, [10], S).value).toBeCloseTo(1.25, 10); // 1.30 → clamped to 1.25
    expect(seasonFactor(idx, 10, [11], S).value).toBeCloseTo(0.8, 10); // 0.769 → clamped to 0.80
    expect(seasonFactor(idx, 11, [11], S)).toEqual({ value: 1, available: true });
    expect(seasonFactor(idx, 9, [10], S)).toEqual({ value: 1, available: true });
  });

  it('clamps to 0.80 at the low end', () => {
    expect(
      seasonFactor(
        new Map([
          [1, 0.5],
          [2, 1],
        ]),
        1,
        [2],
        S,
      ),
    ).toEqual({ value: 0.8, available: true });
  });

  it('averages the indexes of several denominator months (measured variant D)', () => {
    expect(
      seasonFactor(
        new Map([
          [1, 1],
          [2, 1.1],
          [3, 0.9],
        ]),
        1,
        [2, 3, 3, 2],
        S,
      ).value,
    ).toBeCloseTo(1, 10);
  });

  it('is 1, not available, with less than 365 days of history', () => {
    const short = dailySales(addDays(REF, -363), REF, () => 1000);
    expect(monthlyIndexes(toSeries(short), REF, S)).toBeNull();
    expect(seasonFactor(null, 11, [11], S)).toEqual({ value: 1, available: false });
    const exactYear = dailySales(addDays(REF, -364), REF, () => 1000);
    expect(monthlyIndexes(toSeries(exactYear), REF, S)).not.toBeNull();
  });

  it('is 1, not available, when a month has no sales', () => {
    const noJune = dailySales(addDays(REF, -392), REF, (d) => (monthOf(d) === 6 ? null : 1000));
    const i = monthlyIndexes(toSeries(noJune), REF, S);
    expect(seasonFactor(i, 6, [11], S)).toEqual({ value: 1, available: false });
    expect(seasonFactor(i, 11, [6], S)).toEqual({ value: 1, available: false });
    expect(seasonFactor(i, 11, [], S)).toEqual({ value: 1, available: false });
  });

  it('is 1, not available, when the year sold nothing (zero sales)', () => {
    const zero = dailySales(addDays(REF, -392), REF, () => 0);
    expect(monthlyIndexes(toSeries(zero), REF, S)).toBeNull();
    expect(
      seasonFactor(
        new Map([
          [1, 1],
          [2, 0],
        ]),
        1,
        [2],
        S,
      ),
    ).toEqual({ value: 1, available: false });
  });
});

describe('holidayFactor (estimated from the station, P5-T2)', () => {
  // 1,000 L a day; each holiday sells `onHoliday`.
  const HOLIDAYS = [
    '2026-01-01',
    '2026-01-14',
    '2026-03-20',
    '2026-04-09',
    '2026-05-01',
    '2026-07-25',
  ];
  const run = (count: number, onHoliday: number, params: StatParams = FC_STAT_1_0_0) => {
    const days = new Set(HOLIDAYS.slice(0, count));
    const series = toSeries(
      dailySales(addDays(REF, -392), REF, (d) => (days.has(d) ? onHoliday : 1000)),
    );
    return holidayFactor(series, days, days, REF, params);
  };

  it('is holiday sales ÷ their weekday baselines', () => {
    expect(run(6, 900)).toEqual({ value: 0.9, available: true });
  });

  it('needs at least 5 usable holidays: 4 → 1, not available; 5 → estimated', () => {
    expect(run(4, 900)).toEqual({ value: 1, available: false });
    expect(run(5, 900)).toEqual({ value: 0.9, available: true });
  });

  it('is clamped to 0.80–1.25', () => {
    expect(run(6, 500).value).toBe(0.8);
    expect(run(6, 2000).value).toBe(1.25);
  });

  it('only counts holidays with sales, inside the year', () => {
    const days = new Set([...HOLIDAYS, '2025-10-15']); // 2025-10-15 is more than 365 days back
    const series = toSeries(
      dailySales(addDays(REF, -392), REF, (d) =>
        d === '2026-01-01' ? null : days.has(d) ? 900 : 1000,
      ),
    );
    expect(holidayFactor(series, days, days, REF, FC_STAT_1_0_0)).toEqual({
      value: 0.9,
      available: true,
    });
    const only4 = toSeries(
      dailySales(addDays(REF, -392), REF, (d) =>
        d === '2026-01-01' || d === '2026-01-14' ? null : days.has(d) ? 900 : 1000,
      ),
    );
    expect(holidayFactor(only4, days, days, REF, FC_STAT_1_0_0).available).toBe(false);
  });

  it('is the fixed 1.10 of the SDD draft in fixed mode (backtest variant B)', () => {
    const fixed = {
      ...FC_STAT_1_0_0,
      holiday: { ...FC_STAT_1_0_0.holiday, mode: 'fixed' as const },
    };
    expect(run(0, 900, fixed)).toEqual({ value: 1.1, available: true });
  });

  it('reads only holiday: true calendar rows (Ramadan rows are not holidays)', () => {
    expect([
      ...holidayDays([
        { date: '2026-03-01', name: 'Ramadan', holiday: false },
        { date: '2026-03-20', name: 'Eid al-Fitr', holiday: true },
      ]),
    ]).toEqual(['2026-03-20']);
  });
});

describe('ordersFactor (Equation 5, neutral in Phase 5) and impactPct (Equation 7)', () => {
  it('orders: 1, not available', () => {
    expect(ordersFactor()).toEqual({ value: 1, available: false });
  });

  it('impact: 100 × the mean of (m − 1), to one decimal, never −0', () => {
    expect(impactPct([1, 1, 1.08, 1, 1, 1, 1])).toBe(1.1);
    expect(impactPct([0.95, 0.95, 1, 1, 1, 1, 1])).toBe(-1.4);
    expect(impactPct([1, 1, 1, 1, 1, 1, 1])).toBe(0);
    expect(Object.is(impactPct([0.9995, 1, 1, 1, 1, 1, 1]), -0)).toBe(false);
  });
});
