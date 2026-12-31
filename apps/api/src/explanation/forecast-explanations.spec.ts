// P5-T4 the forecast sentences (ALG-08, catalogue tpl-1.2.0): one case per template choice, including
// those the seeded year never reaches (decision table: factor state → template).
import { describe, expect, it } from 'vitest';
import { stockout } from '@venzini/contracts';
import type { FactorResult, ForecastResult } from '../forecast/engine/forecast-engine';
import { explainForecast, sortFactors, tankLevelFactor } from './forecast-explanations';

const WEEK = ['03', '04', '05', '06', '07', '08', '09'].map((d) => `2026-11-${d}`);

function result(over: Partial<ForecastResult> = {}): ForecastResult {
  return {
    modelVersion: 'fc-stat-1.0.0',
    daily: WEEK.map((date) => ({
      date,
      litres: 1000,
      confidence: 80,
      bandLow: 900,
      bandHigh: 1100,
      missingInputs: [],
    })),
    overallConfidence: 80,
    uncertain: false,
    baseline: 'own',
    degraded: false,
    factors: [],
    confidenceNotes: { reasons: [], variationPct: 9, missingSalesDays: 0, missingWeatherDays: 0 },
    ...over,
  };
}

/** The sentence of one factor. */
const say = (factor: FactorResult, over: Partial<ForecastResult> = {}) =>
  explainForecast({
    stationId: 'ST014',
    fuelName: 'Petrol 95',
    result: result({ factors: [factor], ...over }),
  }).factors[0]!.explanation;

describe('recent sales (TPL-FC-01, 12, 13, 14)', () => {
  const f = (degraded: boolean): FactorResult => ({
    factor: 'recent_sales',
    impactPct: 0,
    available: true,
    averageLitres: 1234,
    day: '2026-11-03',
    degraded,
  });
  it.each([
    ['own', false, 'Recent Petrol 95 sales average 1,234 L per day on Tuesdays.'],
    ['own', true, 'Recent Petrol 95 sales average 1,234 L per day over the last 4 weeks.'],
    [
      'similar_stations',
      false,
      'Petrol 95 sales at similar stations average 1,234 L per day on Tuesdays, adjusted to the size of this tank.',
    ],
    [
      'similar_stations',
      true,
      'Petrol 95 sales at similar stations average 1,234 L per day over the last 4 weeks, adjusted to the size of this tank.',
    ],
  ] as const)('%s baseline, degraded %s', (baseline, degraded, sentence) => {
    expect(say(f(degraded), { baseline })).toBe(sentence);
  });
});

describe('seasonality (TPL-FC-15 to 18)', () => {
  const f = (
    over: Partial<Exclude<Extract<FactorResult, { factor: 'seasonality' }>, { byModel: true }>>,
  ): FactorResult => ({
    factor: 'seasonality',
    impactPct: 0,
    available: true,
    month: 11,
    indexPct: -11,
    change: null,
    ...over,
  });
  it('no change this week, the month usually lower: TPL-FC-15', () => {
    expect(say(f({}))).toBe(
      'November demand is usually 11% lower than average; no extra change is applied this week.',
    );
    expect(say(f({ indexPct: 7 }))).toBe(
      'November demand is usually 7% higher than average; no extra change is applied this week.',
    );
  });
  it('the week moves into a month that usually differs: TPL-FC-16', () => {
    const change = { month: 11, refMonth: 10, usualPct: -9 };
    expect(say(f({ month: 10, change, impactPct: -5.1 }))).toBe(
      'November demand is usually 9% lower than in October.',
    );
  });
  it('a month close to the yearly average, or a move of 0%: TPL-FC-17', () => {
    expect(say(f({ indexPct: 0 }))).toBe('November demand is usually close to the yearly average.');
    expect(say(f({ indexPct: 0, change: { month: 12, refMonth: 11, usualPct: 0 } }))).toBe(
      'November demand is usually close to the yearly average.',
    );
  });
  it('not available: TPL-FC-18', () => {
    expect(say(f({ available: false, indexPct: 0 }))).toBe(
      'Seasonality is not used: not enough sales history to compare months.',
    );
  });
});

describe('weather (TPL-FC-03, 19, 20, 27)', () => {
  const strongest = (condition: 'rain' | 'sunny' | 'cloudy', tempC: number, effectPct: number) => ({
    date: '2026-11-05',
    condition,
    tempC,
    effectPct,
  });
  const f = (s: ReturnType<typeof strongest> | null, missingDays = 0): FactorResult => ({
    factor: 'weather',
    impactPct: 0,
    available: missingDays === 0,
    strongest: s,
    missingDays,
  });
  it.each([
    [strongest('rain', 12, -5), 'Rainy weather (12 °C) on 05 Nov 2026 lowers demand by 5%.'],
    [strongest('sunny', 31, 4), 'Hot weather (31 °C) on 05 Nov 2026 raises demand by 4%.'],
    [
      strongest('rain', 30, -1.2),
      'Hot and rainy weather (30 °C) on 05 Nov 2026 lowers demand by 1.2%.',
    ],
    [strongest('cloudy', 25, 2), 'Cloudy weather (25 °C) on 05 Nov 2026 raises demand by 2%.'],
  ])('a day moves demand: TPL-FC-03 (%#)', (s, sentence) => {
    expect(say(f(s))).toBe(sentence);
  });
  it('and some days are missing: TPL-FC-27', () => {
    expect(say(f(strongest('rain', 12, -5), 2))).toBe(
      'Rainy weather (12 °C) on 05 Nov 2026 lowers demand by 5%; weather is missing for 2 of 7 days.',
    );
  });
  it('no day moves demand: TPL-FC-19, or TPL-FC-20 with missing days', () => {
    expect(say(f(null))).toBe(
      'No hot or rainy days are expected this week, so weather does not change demand.',
    );
    expect(say(f(null, 7))).toBe(
      'Weather is missing for 7 of 7 days; those days assume no weather effect.',
    );
  });
});

describe('local events (TPL-FC-04, 21, 28)', () => {
  const f = (impactPct: number | null): FactorResult => ({
    factor: 'local_events',
    impactPct: 0,
    available: true,
    event: impactPct === null ? null : { date: '2026-11-07', name: 'A road race', impactPct },
  });
  it.each([
    [8, 'A road race on 07 Nov 2026 raises expected demand by 8%.'],
    [-10, 'A road race on 07 Nov 2026 lowers expected demand by 10%.'],
    [2.5, 'A road race on 07 Nov 2026 raises expected demand by 2.5%.'],
    [0, 'A road race on 07 Nov 2026 is not expected to change demand.'],
    [null, 'No local events are expected this week.'],
  ])('impact %s', (impact, sentence) => {
    expect(say(f(impact))).toBe(sentence);
  });
});

describe('calendar (TPL-FC-05, 22, 23, 29)', () => {
  const f = (effectPct: number | null, available = true): FactorResult => ({
    factor: 'calendar',
    impactPct: 0,
    available,
    holiday: effectPct === null ? null : { date: '2026-11-07', name: 'A holiday', effectPct },
  });
  it.each([
    [f(-15), 'A holiday on 07 Nov 2026 lowers demand by 15%.'],
    [f(6), 'A holiday on 07 Nov 2026 raises demand by 6%.'],
    [f(0), 'A holiday on 07 Nov 2026: past holidays show no clear change in demand.'],
    [
      f(0, false),
      'A holiday on 07 Nov 2026: too few past holidays to estimate its effect, so none is applied.',
    ],
    [f(null), 'No public holidays this week.'],
  ])('%#', (factor, sentence) => {
    expect(say(factor)).toBe(sentence);
  });
});

describe('previous orders (TPL-FC-24, 06)', () => {
  it('not used in Phase 5: TPL-FC-24', () => {
    expect(say({ factor: 'previous_orders', impactPct: 0, available: false, ratioPct: null })).toBe(
      'Previous orders are not used in this forecast yet.',
    );
  });
  it('an engine that uses them: TPL-FC-06', () => {
    expect(say({ factor: 'previous_orders', impactPct: 1, available: true, ratioPct: -12 })).toBe(
      'Deliveries in the last 28 days were 12% below sales.',
    );
  });
});

describe('uncertain reason and baseline note (TPL-FC-08 to 11)', () => {
  const explain = (over: Partial<ForecastResult>) =>
    explainForecast({ stationId: 'ST020', fuelName: 'Diesel', result: result(over) });
  const uncertain = (reasons: ForecastResult['confidenceNotes']['reasons']) => ({
    overallConfidence: 58,
    uncertain: true,
    confidenceNotes: { reasons, variationPct: 23, missingSalesDays: 3, missingWeatherDays: 2 },
  });

  it('none when not uncertain', () => {
    expect(explain({})).toMatchObject({ uncertainReason: null, baselineNote: null });
  });

  it('the first reason only, in the fixed order', () => {
    expect(
      explain(uncertain(['missing_weather', 'missing_sales_days', 'variation'])).uncertainReason,
    ).toBe('Confidence is 58%: weather data is missing for 2 of 7 days.');
    expect(explain(uncertain(['missing_sales_days', 'variation'])).uncertainReason).toBe(
      'Confidence is 58%: sales data is missing for 3 of the last 28 days.',
    );
    expect(explain(uncertain(['variation'])).uncertainReason).toBe(
      'Confidence is 58%: sales here usually go up or down by about 23%.',
    );
  });

  it('a short history: TPL-FC-09 as both the note and the reason', () => {
    const e = explain({
      ...uncertain(['short_history', 'variation']),
      baseline: 'similar_stations',
    });
    const note =
      'Little sales history for ST020 Diesel: forecast based on similar stations, confidence 58%.';
    expect(e).toMatchObject({ baselineNote: note, uncertainReason: note });
  });
});

describe('tank level (TPL-FC-07, 25, 26, 30), on read', () => {
  const daily = WEEK.map((date) => ({ date, litres: 1000 }));
  it('runs out within the week: TPL-FC-07 with the Eq. 13 day', () => {
    expect(tankLevelFactor(3000, daily, 'ST014')).toEqual({
      factor: 'current_tank_level',
      impact_pct: 0,
      available: true,
      explanation: 'Current stock (3,000 L) runs out on 05 Nov 2026 if no delivery arrives.',
    });
  });
  it('empty tank (level 0 or less): TPL-FC-30, never "runs out", and 0 hours to stockout', () => {
    for (const level of [0, -5]) {
      expect(tankLevelFactor(level, daily, 'ST014')).toEqual({
        factor: 'current_tank_level',
        impact_pct: 0,
        available: true,
        explanation: 'This tank is empty: no fuel is left at ST014.',
      });
      expect(stockout(level, [1000])).toEqual({ hours: 0, day: 1 });
    }
    expect(tankLevelFactor(1, daily, 'ST014').explanation).toBe(
      'Current stock (1 L) runs out on 03 Nov 2026 if no delivery arrives.',
    );
  });
  it('lasts the week: TPL-FC-25', () => {
    expect(tankLevelFactor(7001, daily, 'ST014').explanation).toBe(
      'Current stock (7,001 L) lasts beyond 09 Nov 2026 at the forecast demand.',
    );
  });
  it('no level: TPL-FC-26, not available', () => {
    expect(tankLevelFactor(null, daily, 'ST017')).toMatchObject({
      available: false,
      explanation: 'Current stock is unknown: this station has no tank level.',
    });
  });
});

describe('sortFactors', () => {
  it('largest |impact| first; ties in a fixed order', () => {
    const row = (
      factor: Parameters<typeof sortFactors>[0][number]['factor'],
      impact_pct: number,
    ) => ({
      factor,
      impact_pct,
      available: true,
      explanation: '',
    });
    const sorted = sortFactors([
      row('previous_orders', 0),
      row('calendar', 0),
      row('local_events', 1.9),
      row('weather', -2.4),
      row('current_tank_level', 0),
      row('recent_sales', 0),
      row('seasonality', 0),
    ]);
    expect(sorted.map((f) => f.factor)).toEqual([
      'weather',
      'local_events',
      'recent_sales',
      'current_tank_level',
      'seasonality',
      'calendar',
      'previous_orders',
    ]);
  });
});

describe('the trained model says only what it knows (TPL-FC-05, 20, 23, 31 to 38; P9-T5)', () => {
  const base = { byModel: true, available: true } as const;
  const season = (impactPct: number) => say({ ...base, factor: 'seasonality', impactPct });
  const temperature = (
    over: Partial<Extract<FactorResult, { factor: 'weather'; byModel: true }>> = {},
  ) =>
    say({
      ...base,
      factor: 'weather',
      impactPct: 0.4,
      strongest: { date: '2026-11-05', tempC: 14, effectPct: -1.2 },
      missingDays: 0,
      pastMissing: false,
      ...over,
    });
  const holiday = (effectPct: number | null, impactPct = 0) =>
    say({
      ...base,
      factor: 'calendar',
      impactPct,
      holiday: effectPct === null ? null : { date: '2026-11-04', name: 'Test Day', effectPct },
    });

  it('the time of the year', () => {
    expect(season(2.5)).toBe(
      'The time of the year raises the forecast by 2.5%, compared with the average of the year.',
    );
    expect(season(-1)).toContain('lowers the forecast by 1%');
    expect(season(0)).toBe('The time of the year does not change the forecast this week.');
  });

  it('the temperature, never the rain', () => {
    expect(temperature()).toBe(
      'A temperature of 14 °C on 05 Nov 2026 lowers the forecast by 1.2%.',
    );
    expect(temperature({ missingDays: 2 })).toBe(
      'A temperature of 14 °C on 05 Nov 2026 lowers the forecast by 1.2%; weather is missing for 2 of 7 days.',
    );
    expect(temperature({ strongest: null })).toBe(
      'The temperature does not change the forecast this week.',
    );
    expect(temperature({ strongest: null, missingDays: 7 })).toBe(
      'Weather is missing for 7 of 7 days; those days assume no weather effect.',
    );
    expect(temperature({ strongest: null, pastMissing: true })).toBe(
      'The temperature is not used: weather is missing for some of the last 28 days.',
    );
  });

  it('the holidays', () => {
    expect(holiday(-6)).toBe('Test Day on 04 Nov 2026 lowers demand by 6%.');
    expect(holiday(0)).toBe('Test Day on 04 Nov 2026 does not change the forecast.');
    expect(holiday(null)).toBe('No public holidays this week.');
    expect(holiday(null, 0.8)).toBe(
      'No public holidays this week; a holiday just before or after it raises the forecast by 0.8%.',
    );
  });
});
