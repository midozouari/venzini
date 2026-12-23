// P5-T7 TC-AI-01b (SRS 16.3): robustness to missing input, on all 40 series at the default reference date
// 02 Nov 2026, with the engine ForecastModule binds to FORECAST_ENGINE.
// - No weather: a forecast is still produced, confidence is lower and weather is named as missing.
// - 10% of the sales history removed (fixed seed): a forecast is still produced; confidence drops where
//   the engine's 5% rule (more than 5% of the last 28 days without sales, Eq. 9) newly applies, and the
//   missing days are named.
// - No events: a forecast is still produced with the same confidence. A day without an event row has no
//   event (P5-T1), so removing events is not missing input (docs/sdd-deviations.md, P5-T3 row on M).
import type { ForecastEngine, ForecastResult } from '../../src/forecast/engine/forecast-engine';
import { beforeAll, describe, expect, it } from 'vitest';
import { inputFor, loadSampleData, type SampleData } from '../backtest/forecast-backtest';
import {
  boundEngineClass,
  gapDays,
  withoutTenPercent,
  withoutWeather,
} from './forecast-evaluation';

const GAP_DAYS_ABOVE_5_PCT = 2; // 2 of 28 days = 7.1% > 5%; 1 of 28 = 3.6% is not.

let data: SampleData;
let engine: ForecastEngine;
let series: { stationId: string; fuel: string }[];
const normal = new Map<string, ForecastResult>();

const name = (s: { stationId: string; fuel: string }) => `${s.stationId} ${s.fuel}`;

async function forecastAll(
  from: SampleData,
  adapt: (i: NonNullable<ReturnType<typeof inputFor>>) => typeof i = (i) => i,
): Promise<Map<string, ForecastResult>> {
  const out = new Map<string, ForecastResult>();
  for (const s of series) {
    const input = inputFor(from, s.stationId, s.fuel, from.referenceDate, engine.historyDays)!;
    out.set(name(s), await engine.forecast(adapt(input)));
  }
  return out;
}

beforeAll(async () => {
  data = loadSampleData();
  engine = new (boundEngineClass())();
  series = data.stations.flatMap((s) =>
    data.fuels.flatMap((fuel) =>
      inputFor(data, s.id, fuel, data.referenceDate) ? [{ stationId: s.id, fuel }] : [],
    ),
  );
  for (const [k, v] of await forecastAll(data)) normal.set(k, v);
}, 120_000);

describe('TC-AI-01b: no weather', () => {
  let run: Map<string, ForecastResult>;
  beforeAll(async () => {
    run = await forecastAll(data, withoutWeather);
  });

  it('still forecasts all 40 series, 7 days each', () => {
    expect(series).toHaveLength(40);
    for (const s of series) expect(run.get(name(s))!.daily, name(s)).toHaveLength(7);
  });

  it('gives every series a lower confidence', () => {
    for (const s of series)
      expect(run.get(name(s))!.overallConfidence, name(s)).toBeLessThan(
        normal.get(name(s))!.overallConfidence,
      );
  });

  it('names weather as missing on every day and as the reason of the uncertain forecast', () => {
    for (const s of series) {
      const r = run.get(name(s))!;
      expect(r.daily.map((d) => d.missingInputs)).toEqual(Array(7).fill(['weather']));
      expect(r.confidenceNotes.missingWeatherDays, name(s)).toBe(7);
      expect(r.factors.find((f) => f.factor === 'weather')).toMatchObject({
        available: false,
        missingDays: 7,
      });
      expect(r.uncertain, name(s)).toBe(true);
      expect(r.confidenceNotes.reasons, name(s)).toContain('missing_weather');
    }
  });
});

describe('TC-AI-01b: 10% of the sales history removed (fixed seed)', () => {
  let thinned: SampleData;
  let run: Map<string, ForecastResult>;
  beforeAll(async () => {
    thinned = withoutTenPercent(data, data.referenceDate);
    run = await forecastAll(thinned);
  });

  const gaps = (from: SampleData, s: { stationId: string; fuel: string }) =>
    gapDays(from, s.stationId, s.fuel, from.referenceDate);

  it('removes 10% of every series, the same days every run', () => {
    for (const [k, list] of data.sales) {
      const known = list.filter((x) => x.date <= data.referenceDate).length;
      expect(known - thinned.sales.get(k)!.length, k).toBe(Math.round(known / 10));
    }
    const again = withoutTenPercent(data, data.referenceDate);
    expect([...again.sales]).toEqual([...thinned.sales]);
  });

  it('still forecasts all 40 series, 7 days each', () => {
    for (const s of series) expect(run.get(name(s))!.daily, name(s)).toHaveLength(7);
  });

  it('names the missing days of the last 28 for every series', () => {
    for (const s of series) {
      const r = run.get(name(s))!;
      expect(r.confidenceNotes.missingSalesDays, name(s)).toBe(gaps(thinned, s));
      if (gaps(thinned, s) >= GAP_DAYS_ABOVE_5_PCT)
        expect(r.confidenceNotes.reasons, name(s)).toContain('missing_sales_days');
    }
  });

  it('lowers confidence where the 5% rule newly applies; elsewhere the rule explains why not', () => {
    for (const s of series) {
      const before = normal.get(name(s))!.overallConfidence;
      const after = run.get(name(s))!.overallConfidence;
      const newlyAbove =
        gaps(data, s) < GAP_DAYS_ABOVE_5_PCT && gaps(thinned, s) >= GAP_DAYS_ABOVE_5_PCT;
      if (newlyAbove) expect(after, name(s)).toBeLessThan(before);
      // A series whose confidence does not drop had its rule unchanged: still at most 1 missing day of
      // 28, or already above 5% before (docs/ai-evaluation.md lists them).
      else if (after >= before) expect(newlyAbove, name(s)).toBe(false);
    }
  });
});

describe('TC-AI-01b: no events (a day without an event row has no event, P5-T1)', () => {
  let run: Map<string, ForecastResult>;
  beforeAll(async () => {
    run = await forecastAll(data, (i) => ({ ...i, events: [] }));
  });

  it('still forecasts all 40 series, with the same confidence on every day', () => {
    for (const s of series) {
      const r = run.get(name(s))!;
      expect(r.daily, name(s)).toHaveLength(7);
      expect(
        r.daily.map((d) => d.confidence),
        name(s),
      ).toEqual(normal.get(name(s))!.daily.map((d) => d.confidence));
    }
  });

  it('changes the litres only of the series that had an event in the week', () => {
    const changed = series.filter(
      (s) =>
        JSON.stringify(run.get(name(s))!.daily.map((d) => d.litres)) !==
        JSON.stringify(normal.get(name(s))!.daily.map((d) => d.litres)),
    );
    const withEvent = series.filter(
      (s) => normal.get(name(s))!.factors.find((f) => f.factor === 'local_events')?.impactPct !== 0,
    );
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.map(name)).toEqual(withEvent.map(name));
  });
});
