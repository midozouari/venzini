// P5-T1: the engine rule check passes a correct result and catches each broken rule, on a stand-in engine
// (the real engine comes in P5-T2). Limits tested exactly: 69/70% (BR-27), 13/14 sales days and 60/61%
// (FR-83).
import type { WeatherDay } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import type {
  ForecastEngine,
  ForecastInput,
  ForecastResult,
} from '../forecast/engine/forecast-engine';
import { forecastRuleViolations, salesDaysInWindow } from './forecast-engine-rules';

const REF = '2026-11-02';
const WEEK = [
  '2026-11-03',
  '2026-11-04',
  '2026-11-05',
  '2026-11-06',
  '2026-11-07',
  '2026-11-08',
  '2026-11-09',
];

/** Sales on the last `n` days up to the reference date (16 Oct is the 28th day back). */
function lastDays(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    date: new Date(Date.UTC(2026, 10, 2 - i)).toISOString().slice(0, 10),
    litres: 1000,
  }));
}

function input(over: Partial<ForecastInput> = {}): ForecastInput {
  const weather: WeatherDay[] = WEEK.map((date) => ({
    date,
    available: true,
    temp_c: 20,
    condition: 'sunny',
  }));
  return {
    stationId: 'ST-T1',
    fuelTypeId: 'P95',
    referenceDate: REF,
    capacityL: 20000,
    sales: lastDays(28),
    similarStations: [],
    weather,
    events: [],
    pastWeather: [],
    pastEvents: [],
    calendar: [],
    pastDeliveries: [],
    ...over,
  };
}

/** A stand-in engine that keeps every rule: confidence 87 − 2 per day, ±10% band. */
const engine: ForecastEngine = {
  modelVersion: 'fc-test-0.0.1',
  resultVersions: ['fc-test-0.0.1'],
  historyDays: 365,
  pastFactorDays: 0,
  calendarDaysAhead: 0,
  forecast(i: ForecastInput): Promise<ForecastResult> {
    const short = salesDaysInWindow(i) < 14;
    const noWeather = new Set(i.weather.filter((w) => !w.available).map((w) => w.date));
    const daily = WEEK.map((date, d) => {
      const missing = noWeather.has(date);
      let confidence = 87 - 2 * d - (missing ? 12 : 0);
      if (short) confidence = Math.min(confidence, 60);
      return {
        date,
        litres: 1000,
        confidence,
        bandLow: 900,
        bandHigh: 1100,
        missingInputs: missing ? (['weather'] as const) : [],
      };
    });
    const overall = Math.min(...daily.map((x) => x.confidence));
    return Promise.resolve({
      modelVersion: 'fc-test-0.0.1',
      daily,
      overallConfidence: overall,
      uncertain: overall < 70,
      baseline: short ? 'similar_stations' : 'own',
      degraded: false,
      factors: [
        {
          factor: 'recent_sales',
          impactPct: 0,
          available: true,
          averageLitres: 1000,
          day: WEEK[0]!,
          degraded: false,
        },
        { factor: 'previous_orders', impactPct: 0, available: false, ratioPct: null },
      ],
      confidenceNotes: {
        reasons: overall >= 70 ? [] : short ? ['short_history'] : ['missing_weather'],
        variationPct: 0,
        missingSalesDays: 28 - salesDaysInWindow(i),
        missingWeatherDays: noWeather.size,
      },
    });
  },
};

async function check(i: ForecastInput, change: (r: ForecastResult) => ForecastResult = (r) => r) {
  return forecastRuleViolations(engine, i, change(await engine.forecast(i)));
}

describe('forecastRuleViolations', () => {
  it('passes a result that keeps every rule', async () => {
    expect(await check(input())).toEqual([]);
  });

  it('counts sales days in the 28 days up to the reference date only', () => {
    const old = { date: '2026-10-05', litres: 1000 };
    expect(salesDaysInWindow(input({ sales: [old, ...lastDays(13)] }))).toBe(13);
  });

  it('needs similar stations at 13 sales days but not at 14 (FR-83)', async () => {
    const at13 = input({ sales: lastDays(13) });
    const at14 = input({ sales: lastDays(14) });
    expect(await check(at13)).toEqual([]);
    expect(await check(at14)).toEqual([]);
    expect((await engine.forecast(at13)).baseline).toBe('similar_stations');
    expect((await engine.forecast(at14)).baseline).toBe('own');
    const asOwn = await check(at13, (r) => ({ ...r, baseline: 'own' }));
    expect(asOwn).toContain(
      'FR-83: similar_stations baseline exactly when fewer than 14 of 28 days have sales',
    );
  });

  it('accepts 60% and refuses 61% with similar stations (FR-83)', async () => {
    const at = (pct: number) =>
      check(input({ sales: lastDays(13) }), (r) => {
        const daily = r.daily.map((d, k) => (k === 0 ? { ...d, confidence: pct } : d));
        return { ...r, daily };
      });
    expect(await at(60)).toEqual([]);
    expect(await at(61)).toContain('FR-83: similar-stations confidence is capped at 60%');
  });

  it('flags 69% as uncertain and 70% as not (BR-27)', async () => {
    const withOverall = (pct: number, uncertain: boolean) =>
      check(input(), (r) => {
        const daily = r.daily.map((d, k) => ({ ...d, confidence: k === 6 ? pct : 90 }));
        const reasons = uncertain ? (['variation'] as const) : [];
        return {
          ...r,
          daily,
          overallConfidence: pct,
          uncertain,
          confidenceNotes: { ...r.confidenceNotes, reasons },
        };
      });
    expect(await withOverall(69, true)).toEqual([]);
    expect(await withOverall(70, false)).toEqual([]);
    const rule = 'BR-27: uncertain exactly when overall confidence is below 70%';
    expect(await withOverall(69, false)).toContain(rule);
    expect(await withOverall(70, true)).toContain(rule);
  });

  it('names missing weather on exactly the days it is missing; no event is not missing', async () => {
    const weather = input().weather.map((w): WeatherDay =>
      w.date === '2026-11-07'
        ? { date: w.date, available: false, code: 'ERR-AI-02', input: 'weather' }
        : w,
    );
    const i = input({ weather, events: [] });
    expect(await check(i)).toEqual([]);
    const unnamed = await check(i, (r) => ({
      ...r,
      daily: r.daily.map((d) => ({ ...d, missingInputs: [] })),
    }));
    expect(unnamed).toContain(
      'AI-20: 2026-11-07 missing weather named only when the input says so',
    );
  });

  it('needs a reason exactly when uncertain, each once, in the fixed order (P5-T4)', async () => {
    const withReasons = (reasons: ForecastResult['confidenceNotes']['reasons']) =>
      check(input(), (r) => ({ ...r, confidenceNotes: { ...r.confidenceNotes, reasons } }));
    const present = 'BR-27: uncertain reasons are present exactly when the forecast is uncertain';
    const order = 'BR-27: uncertain reasons each once, in the fixed order';
    expect(await withReasons(['variation'])).toContain(present);
    const noWeather = input().weather.map((w): WeatherDay =>
      w.date >= '2026-11-05'
        ? { date: w.date, available: false, code: 'ERR-AI-02', input: 'weather' }
        : w,
    );
    const uncertain = input({ weather: noWeather });
    expect((await engine.forecast(uncertain)).uncertain).toBe(true);
    expect(await check(uncertain)).toEqual([]);
    const set = (reasons: ForecastResult['confidenceNotes']['reasons']) =>
      check(uncertain, (r) => ({ ...r, confidenceNotes: { ...r.confidenceNotes, reasons } }));
    expect(await set([])).toContain(present);
    expect(await set(['variation', 'missing_weather'])).toContain(order);
    expect(await set(['missing_weather', 'missing_weather'])).toContain(order);
  });

  it('catches each other broken rule', async () => {
    const broken = await check(input(), (r) => ({
      ...r,
      modelVersion: 'a-version-longer-than-20',
      overallConfidence: 1,
      daily: [{ ...r.daily[0]!, litres: -1, confidence: 101, bandLow: 0.5 }, ...r.daily.slice(2)],
      factors: [...r.factors, r.factors[0]!],
    }));
    expect(broken).toEqual(
      expect.arrayContaining([
        'AI-18: modelVersion differs from the engine',
        'TBL-17: modelVersion must be 1 to 20 characters',
        'FR-18: exactly 7 days',
        'FR-18: days are reference date + 1 to + 7, in order',
        'FR-18: 2026-11-03 litres whole and ≥ 0',
        'FR-21: 2026-11-03 confidence whole, 0 to 100',
        'ALG-02: 2026-11-03 band in whole litres',
        'ALG-02: 2026-11-03 band must hold 0 ≤ low ≤ litres ≤ high',
        'FR-21: overall confidence is the lowest daily confidence',
        'FR-22: each factor at most once',
      ]),
    );
  });
});
