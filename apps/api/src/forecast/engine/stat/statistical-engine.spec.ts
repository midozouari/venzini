// The statistical ForecastEngine (fc-stat-1.0.0): ALG-01 demand with ALG-02 confidence, band and flag,
// checked against the SDD 5.9.2 example, the limits and the reusable engine rules (P5-T1).
import { describe, expect, it } from 'vitest';
import { dailySales, forecastInput, plainWeek } from '../../../testing/forecast-input';
import { forecastRuleViolations } from '../../../testing/forecast-engine-rules';
import type { ForecastInput, SimilarStationSales } from '../forecast-engine';
import { addDays } from '../../../data/dates';
import { NoUsableSalesError } from './sales-series';
import { statisticalForecast, StatisticalForecastEngine } from './statistical-engine';

const REF = '2026-11-02';
const FIRST = addDays(REF, -392);
const engine = new StatisticalForecastEngine();

const daysBack = (day: string) => (Date.parse(REF) - Date.parse(day)) / 86_400_000;
/** `a` in the week ending on the reference date, `b` the week before, and so on. */
const alternating = (a: number, b: number) => (day: string) =>
  Math.floor(daysBack(day) / 7) % 2 === 0 ? a : b;
/**
 * Weeks alternating around 1,000 L so that the pooled cv is exactly `cv`: each weekday has 8 values with
 * r = ±x, so cv = sqrt(56 x² / (56 − 7)) and x = cv × sqrt(7/8).
 */
const withCv = (cv: number) => {
  const x = cv * Math.sqrt(7 / 8);
  return alternating(1000 * (1 - x), 1000 * (1 + x));
};
const salesOf = (litres: (day: string) => number | null) => dailySales(FIRST, REF, litres);

async function run(over: Partial<ForecastInput>) {
  const input = forecastInput(over);
  const result = await engine.forecast(input);
  expect(forecastRuleViolations(engine, input, result)).toEqual([]);
  return result;
}

const peer = (litres: (day: string) => number): SimilarStationSales => ({
  stationId: 'ST015',
  capacityL: 24_000,
  sameRegion: true,
  sales: salesOf(litres),
});

describe('StatisticalForecastEngine', () => {
  it('is fc-stat-1.0.0 and reads 393 days', () => {
    expect([engine.modelVersion, engine.historyDays]).toEqual(['fc-stat-1.0.0', 393]);
  });

  it('gives the SDD 5.9.2 example: cv 0.08 → 87% on day 1 down to 75% on day 7', async () => {
    const r = await run({ sales: salesOf(withCv(0.08)) });
    expect(r.daily.map((d) => d.confidence)).toEqual([87, 85, 83, 81, 79, 77, 75]);
    expect([r.overallConfidence, r.uncertain]).toEqual([75, false]);
    // 1,000 L from n = 4 values: sigma = 0.08 × 1,000 × sqrt(1.25) = 89.44; 1.28 × sigma = 114.49.
    expect(r.daily.map((d) => [d.litres, d.bandLow, d.bandHigh])).toEqual(
      Array(7).fill([1000, 886, 1114]),
    );
  });

  it('with the weather missing on day 5 drops that day to 67% and flags the week', async () => {
    const weather = plainWeek(REF).map((w, i) =>
      i === 4
        ? {
            date: w.date,
            available: false as const,
            code: 'ERR-AI-02' as const,
            input: 'weather' as const,
          }
        : w,
    );
    const r = await run({ sales: salesOf(withCv(0.08)), weather });
    expect(r.daily[4]).toMatchObject({ confidence: 67, missingInputs: ['weather'] });
    expect(r.daily.filter((d) => d.missingInputs.length > 0)).toHaveLength(1);
    expect([r.overallConfidence, r.uncertain]).toEqual([67, true]);
  });

  it('TC-AI-02: flags 69% and not 70% (BR-27)', async () => {
    const at70 = await run({ sales: salesOf(withCv(0.13)) }); // 95 − 13 − 12
    const at69 = await run({ sales: salesOf(withCv(0.14)) });
    expect([at70.overallConfidence, at70.uncertain]).toEqual([70, false]);
    expect([at69.overallConfidence, at69.uncertain]).toEqual([69, true]);
  });

  it('takes 10 points for 2 missing sales days of 28, not for 1', async () => {
    const without = (gone: string[]) => salesOf((d) => (gone.includes(d) ? null : 1000));
    const one = await run({ sales: without(['2026-10-20']) });
    const two = await run({ sales: without(['2026-10-20', '2026-10-21']) });
    expect(one.daily[0]?.confidence).toBe(95);
    expect(two.daily[0]?.confidence).toBe(85);
  });

  it('uses its own sales with 14 days of 28 and similar stations, capped at 60, with 13', async () => {
    const last = (n: number) => salesOf((d) => (daysBack(d) < n ? 1000 : null));
    const own = await run({ sales: last(14), similarStations: [peer(() => 1000)] });
    const similar = await run({ sales: last(13), similarStations: [peer(() => 1000)] });
    expect(own.baseline).toBe('own');
    expect(own.daily[0]?.confidence).toBe(85); // cv 0, 14 of 28 days missing
    expect(similar.baseline).toBe('similar_stations');
    expect(similar.daily.map((d) => d.confidence)).toEqual(Array(7).fill(60));
  });

  it('takes cv from the similar stations used and g from the own days', () => {
    const input = forecastInput({
      sales: salesOf((d) => (daysBack(d) < 10 ? 500 : null)),
      similarStations: [
        { ...peer(withCv(0.08)), capacityL: 48_000 },
        { ...peer(() => 9000), stationId: 'ST001', sameRegion: false }, // not used: same region first
      ],
    });
    const f = statisticalForecast(input);
    expect(f.demand.similar).toEqual({ scope: 'region', stationIds: ['ST015'] });
    expect(f.variation[0]?.source).toBe('similar');
    expect(f.variation[0]?.cv).toBeCloseTo(0.08, 12); // one peer: a = 0.08, b = 0
    expect(f.gapShare).toBe(18 / 28);
    // 500 L (half capacity) from n = 4 values; 1.28 × 0.08 × 500 × sqrt(1.25) = 57.24.
    expect(f.result.daily[0]).toMatchObject({ litres: 500, bandLow: 443, bandHigh: 557 });
  });

  it('leaves holidays out of cv', async () => {
    const holiday = '2026-10-20'; // the same weekday as day 1, 2 weeks back
    const sales = salesOf((d) => (d === holiday ? 500 : 1000));
    const calendar = [{ date: holiday, name: 'Evacuation Day', holiday: true }];
    expect((await run({ sales, calendar })).daily[0]?.confidence).toBe(95);
    expect((await run({ sales })).daily[0]?.confidence).toBeLessThan(95);
  });

  it('is clamped at 0 when sales vary by 100%', async () => {
    const r = await run({ sales: salesOf(alternating(0, 2000)) });
    expect(r.daily.map((d) => d.confidence)).toEqual(Array(7).fill(0));
    // cv = sqrt(56 / 49) = 1.069; 1.28 × 1.069 × 1,000 × sqrt(1.25) = 1,529.9.
    expect(r.daily[0]).toMatchObject({ litres: 1000, bandLow: 0, bandHigh: 2530 });
  });

  it('gives 95% and a single-point band with cv = 0', async () => {
    const r = await run({});
    expect(r.daily.map((d) => d.confidence)).toEqual([95, 93, 91, 89, 87, 85, 83]);
    expect(r.daily.every((d) => d.bandLow === 1000 && d.bandHigh === 1000)).toBe(true);
  });

  it('gives 0 L with a 0 band and 0% confidence for a tank that sold nothing', async () => {
    const r = await run({ sales: salesOf(() => 0) });
    expect(r.daily.every((d) => d.litres === 0 && d.bandLow === 0 && d.bandHigh === 0)).toBe(true);
    expect([r.overallConfidence, r.uncertain]).toEqual([0, true]);
  });

  it('never lowers confidence for the neutral orders factor', async () => {
    const pastDeliveries = [{ date: '2026-10-30', litres: 8000 }];
    expect((await run({ pastDeliveries })).daily[0]?.confidence).toBe(95);
  });

  it('gives the same output for the same input (NFR-13)', async () => {
    const input = forecastInput({ sales: salesOf(withCv(0.08)) });
    expect(await new StatisticalForecastEngine().forecast(input)).toEqual(
      await engine.forecast(input),
    );
  });

  it('rejects with NoUsableSalesError when no station has usable sales', async () => {
    await expect(engine.forecast(forecastInput({ sales: [] }))).rejects.toBeInstanceOf(
      NoUsableSalesError,
    );
  });
});
