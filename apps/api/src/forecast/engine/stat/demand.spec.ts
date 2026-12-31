import type { WeatherDay } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { dailySales, forecastInput, plainWeek } from '../../../testing/forecast-input';
import type { ForecastInput } from '../forecast-engine';
import { addDays } from '../../../data/dates';
import { monthOf } from './days';
import { forecastDemand } from './demand';
import { FC_STAT_1_0_0, type StatParams } from './fc-stat.params';
import { NoUsableSalesError } from './sales-series';

const REF = '2026-11-02'; // a Monday; day 1 = Tuesday 03 Nov
const litresOf = (input: ForecastInput, params?: StatParams) =>
  forecastDemand(input, params).daily.map((d) => d.litres);
const factor = (input: ForecastInput, name: string) =>
  forecastDemand(input).factors.find((f) => f.factor === name);
const withWeather = (ref: string, day: number, w: Partial<WeatherDay>): WeatherDay[] =>
  plainWeek(ref).map((x, i) => (i === day - 1 ? ({ ...x, ...w } as WeatherDay) : x));

describe('forecastDemand (ALG-01, fc-stat-1.0.0)', () => {
  it('SDD worked example without noise and with orders neutral: 4,175 × 0.95 × 1.08 = 4,284 L', () => {
    // Reference Sunday 08 Nov; Monday 09 Nov is day 1. The last four Mondays: 4,200, 4,000, 4,400, 4,100.
    const ref = '2026-11-08';
    const mondays: Record<string, number> = {
      '2026-11-02': 4200,
      '2026-10-26': 4000,
      '2026-10-19': 4400,
      '2026-10-12': 4100,
    };
    const input = forecastInput({
      referenceDate: ref,
      sales: dailySales(addDays(ref, -392), ref, (d) => mondays[d] ?? 4000),
      weather: withWeather(ref, 1, { temp_c: 18, condition: 'rain' }),
      events: [{ date: '2026-11-09', name: 'A football match', impact_pct: 8 }],
    });
    const day1 = forecastDemand(input).daily[0]!;
    expect(day1.baselineLitres).toBe(4175);
    expect(day1.multipliers).toEqual({
      season: 1,
      weather: 0.95,
      event: 1.08,
      calendar: 1,
      orders: 1,
    });
    expect(day1.litres).toBe(4284); // 4,283.55 rounded
  });

  it('forecasts 7 whole-litre days, day 1 = reference date + 1 (FR-18)', () => {
    const r = forecastDemand(forecastInput());
    expect(r.daily.map((d) => d.date)).toEqual([
      '2026-11-03',
      '2026-11-04',
      '2026-11-05',
      '2026-11-06',
      '2026-11-07',
      '2026-11-08',
      '2026-11-09',
    ]);
    expect(r.daily.every((d) => d.litres === 1000)).toBe(true);
    expect(r).toMatchObject({
      modelVersion: 'fc-stat-1.0.0',
      baseline: 'own',
      degraded: false,
      similar: null,
    });
  });

  describe('each factor alone', () => {
    it('weather: rain on day 2 → 950 L, ≥ 30 °C on day 3 → 1,040 L', () => {
      const weather = withWeather(REF, 2, { condition: 'rain' }).map((w, i) =>
        i === 2 ? { ...w, temp_c: 30 } : w,
      );
      expect(litresOf(forecastInput({ weather }))).toEqual([
        1000, 950, 1040, 1000, 1000, 1000, 1000,
      ]);
    });

    it('event: +8% on day 3 → 1,080 L', () => {
      const events = [{ date: '2026-11-05', name: 'A football match', impact_pct: 8 }];
      expect(litresOf(forecastInput({ events }))[2]).toBe(1080);
    });

    it('calendar: a holiday on day 4 gets the station’s estimated holiday factor', () => {
      const past = ['2026-01-01', '2026-01-14', '2026-03-20', '2026-04-09', '2026-05-01'];
      const holidays = new Set([...past, '2026-11-06']);
      const input = forecastInput({
        sales: dailySales(addDays(REF, -392), REF, (d) => (holidays.has(d) ? 880 : 1000)),
        calendar: [...holidays].map((date) => ({ date, name: 'A holiday', holiday: true })),
      });
      expect(litresOf(input)).toEqual([1000, 1000, 1000, 880, 1000, 1000, 1000]);
    });

    it('season: October reference, November target days → I(Nov) / I(Oct), clamped to 1.25', () => {
      const ref = '2026-10-31';
      const input = forecastInput({
        referenceDate: ref,
        sales: dailySales(addDays(ref, -392), ref, (d) => (monthOf(d) === 11 ? 1100 : 1000)),
      });
      // I(Nov) / I(Oct) = 1,100 / 1,000 = 1.10
      expect(litresOf(input)).toEqual([1100, 1100, 1100, 1100, 1100, 1100, 1100]);
      const steep = forecastInput({
        referenceDate: ref,
        sales: dailySales(addDays(ref, -392), ref, (d) => (monthOf(d) === 11 ? 1600 : 1000)),
      });
      expect(litresOf(steep)[0]).toBe(1250);
    });

    it('orders: neutral (1, not available, ratio null)', () => {
      expect(factor(forecastInput(), 'previous_orders')).toEqual({
        factor: 'previous_orders',
        impactPct: 0,
        available: false,
        ratioPct: null,
      });
    });
  });

  it('falls back to the 28-day mean, marked degraded, with fewer than 2 same-weekday values', () => {
    // Tuesdays 27 Oct, 20 Oct and 13 Oct have no sales: day 1 (Tuesday 03 Nov) has only 1 value.
    const gaps = new Set(['2026-10-27', '2026-10-20', '2026-10-13']);
    const input = forecastInput({
      sales: dailySales(addDays(REF, -392), REF, (d) =>
        gaps.has(d) ? null : d === '2026-11-01' ? 3500 : 1000,
      ),
    });
    const r = forecastDemand(input);
    expect(r.degraded).toBe(true);
    expect(r.daily[0]).toMatchObject({
      degraded: true,
      litres: Math.round((24 * 1000 + 3500) / 25),
    });
    expect(r.daily[1]!.degraded).toBe(false);
  });

  it('leaves a past holiday out of the weekday baseline; the plain SDD formula keeps it', () => {
    // Thursday 15 Oct is a holiday selling 500 L; the forecast for Thursday 05 Nov (day 3).
    const input = forecastInput({
      sales: dailySales(addDays(REF, -392), REF, (d) => (d === '2026-10-15' ? 500 : 1000)),
      calendar: [{ date: '2026-10-15', name: 'Evacuation Day', holiday: true }],
    });
    expect(litresOf(input)[2]).toBe(1000);
    const plain: StatParams = {
      ...FC_STAT_1_0_0,
      holiday: { ...FC_STAT_1_0_0.holiday, mode: 'fixed', excludeFromBaseline: false },
    };
    expect(litresOf(input, plain)[2]).toBe(875);
  });

  it('variant D takes the season denominator from the months of the baseline days', () => {
    const ref = '2026-11-02';
    const input = forecastInput({
      sales: dailySales(addDays(ref, -392), ref, (d) => (monthOf(d) === 11 ? 1100 : 1000)),
    });
    const d: StatParams = {
      ...FC_STAT_1_0_0,
      season: { ...FC_STAT_1_0_0.season, denominator: 'baseline_days' },
    };
    // Day 1 (03 Nov): baseline days 27, 20, 13 and 06 Oct, all October → I(Nov) / I(Oct) = 1.10 × 1,000 L.
    expect(litresOf(input, d)[0]).toBe(1100);
    // fc-stat-1.0.0: denominator = November (the reference month) → 1.
    expect(litresOf(input)[0]).toBe(1000);
  });

  it('is never negative', () => {
    const events = [{ date: '2026-11-03', name: 'Road works nearby', impact_pct: -150 }];
    expect(litresOf(forecastInput({ events }))[0]).toBe(0);
  });

  it('uses similar stations with 13 days of own sales and its own sales with 14 (FR-83)', () => {
    const peer = {
      stationId: 'ST009',
      capacityL: 12_000,
      sameRegion: true,
      sales: dailySales(addDays(REF, -392), REF, () => 600),
    };
    const own = (days: number) => dailySales(addDays(REF, -(days - 1)), REF, () => 1000);
    const short = forecastDemand(forecastInput({ sales: own(13), similarStations: [peer] }));
    expect(short).toMatchObject({ baseline: 'similar_stations', similar: { scope: 'region' } });
    expect(short.daily[0]!.litres).toBe(1200); // 600 × 24,000 / 12,000
    const enough = forecastDemand(forecastInput({ sales: own(14), similarStations: [peer] }));
    expect(enough.baseline).toBe('own');
    expect(enough.daily[0]!.litres).toBe(1000);
  });

  it('throws NoUsableSalesError when no station has usable sales', () => {
    expect(() => forecastDemand(forecastInput({ sales: [] }))).toThrow(NoUsableSalesError);
  });

  it('gives the same output for the same input, and does not change the input (NFR-13)', () => {
    const input = forecastInput({
      weather: withWeather(REF, 4, {
        available: false,
        code: 'ERR-AI-02',
        input: 'weather',
      } as never),
      events: [{ date: '2026-11-05', name: 'A football match', impact_pct: 8 }],
    });
    const before = JSON.stringify(input);
    expect(forecastDemand(input)).toEqual(forecastDemand(input));
    expect(JSON.stringify(input)).toBe(before);
  });

  describe('factors (FR-22, Equation 7)', () => {
    const events = [
      { date: '2026-11-07', name: 'A trade fair', impact_pct: 5 },
      { date: '2026-11-05', name: 'A football match', impact_pct: 8 },
    ];
    const weather = plainWeek(REF).map((w, i): WeatherDay => {
      if (i === 1) return { ...w, condition: 'rain' };
      if (i === 5) return { date: w.date, available: false, code: 'ERR-AI-02', input: 'weather' };
      return w;
    });
    const r = forecastDemand(forecastInput({ events, weather }));

    it('lists each engine factor once', () => {
      expect(r.factors.map((f) => f.factor)).toEqual([
        'recent_sales',
        'seasonality',
        'weather',
        'local_events',
        'calendar',
        'previous_orders',
      ]);
    });

    it('gives each factor its average weekly impact and the values of its sentence', () => {
      expect(r.factors).toEqual([
        {
          factor: 'recent_sales',
          impactPct: 0,
          available: true,
          averageLitres: 1000,
          day: '2026-11-03',
          degraded: false,
        },
        {
          factor: 'seasonality',
          impactPct: 0,
          available: true,
          month: 11,
          indexPct: 0,
          change: null,
        },
        {
          factor: 'weather',
          impactPct: -0.7, // (0.95 − 1) / 7
          available: false,
          strongest: { date: '2026-11-04', condition: 'rain', tempC: 20, effectPct: -5 },
          missingDays: 1,
        },
        {
          factor: 'local_events',
          impactPct: 1.9, // (0.08 + 0.05) / 7
          available: true,
          event: { date: '2026-11-05', name: 'A football match', impactPct: 8 },
        },
        // No holiday this week: nothing to estimate, so the factor is known (P5-T4).
        { factor: 'calendar', impactPct: 0, available: true, holiday: null },
        { factor: 'previous_orders', impactPct: 0, available: false, ratioPct: null },
      ]);
    });

    it('names a holiday of the week it cannot estimate as not available (P5-T4)', () => {
      const input = forecastInput({
        calendar: [{ date: '2026-11-04', name: 'A holiday', holiday: true }],
      });
      expect(factor(input, 'calendar')).toEqual({
        factor: 'calendar',
        impactPct: 0,
        available: false,
        holiday: { date: '2026-11-04', name: 'A holiday', effectPct: 0 },
      });
    });

    it('names the month the week moves to and how it usually compares (P5-T4)', () => {
      // Reference 29 Oct 2026: day 1 is 30 Oct, days 3 to 7 are in November. October sells 1,000 L a
      // day, November 900 L: November's index is 10% below October's.
      const ref = '2026-10-29';
      const input = forecastInput({
        referenceDate: ref,
        sales: dailySales(addDays(ref, -392), ref, (d) => (d.slice(5, 7) === '11' ? 900 : 1000)),
        weather: plainWeek(ref),
      });
      expect(factor(input, 'seasonality')).toMatchObject({
        available: true,
        month: 10,
        change: { month: 11, refMonth: 10, usualPct: -10 },
      });
      const stays = factor(forecastInput(), 'seasonality');
      expect(stays).toMatchObject({ change: null, impactPct: 0 });
    });

    it('names the first holiday of the week with the estimated effect', () => {
      const past = ['2026-01-01', '2026-01-14', '2026-03-20', '2026-04-09', '2026-05-01'];
      const all = [...past, '2026-11-08', '2026-11-04'];
      const input = forecastInput({
        sales: dailySales(addDays(REF, -392), REF, (d) => (past.includes(d) ? 880 : 1000)),
        calendar: all.map((date) => ({ date, name: `Holiday ${date}`, holiday: true })),
      });
      expect(factor(input, 'calendar')).toEqual({
        factor: 'calendar',
        impactPct: -3.4, // 2 × (0.88 − 1) / 7
        available: true,
        holiday: { date: '2026-11-04', name: 'Holiday 2026-11-04', effectPct: -12 },
      });
    });

    it('has no strongest weather day when the weather never moves demand', () => {
      const w = factor(forecastInput(), 'weather');
      expect(w).toMatchObject({ available: true, strongest: null, missingDays: 0, impactPct: 0 });
    });
  });
});
