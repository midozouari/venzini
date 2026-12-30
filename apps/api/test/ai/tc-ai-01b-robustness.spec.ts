// P5-T7 TC-AI-01b (SRS 16.3): robustness to missing input, on all 40 series at the default reference date
// 02 Nov 2026, with the engine ForecastModule binds to FORECAST_ENGINE.
// - No weather: a forecast is still produced, confidence is lower and weather is named as missing.
// - 10% of the sales history removed (fixed seed): a forecast is still produced; confidence drops where
//   the engine's 5% rule (more than 5% of the last 28 days without sales, Eq. 9) newly applies, and the
//   missing days are named.
// - No events: a forecast is still produced with the same confidence. A day without an event row has no
//   event (P5-T1), so removing events is not missing input (docs/sdd-deviations.md, P5-T3 row on M).
import { SIMILAR_STATIONS_CONFIDENCE_CAP_PCT } from '@venzini/contracts';
import type { ForecastEngine, ForecastResult } from '../../src/forecast/engine/forecast-engine';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadSampleData, type SampleData } from '../backtest/forecast-backtest';
import { boundEngine, gapDays, withoutTenPercent, withoutWeather } from './forecast-evaluation';
import { productionInput } from './production-input';

const GAP_DAYS_ABOVE_5_PCT = 2; // 2 of 28 days = 7.1% > 5%; 1 of 28 = 3.6% is not.

/**
 * The 12 series whose confidence does not drop with 10% of the history removed, and why the 5% rule
 * leaves them alone (docs/ai-evaluation.md, docs/sdd-deviations.md P5-T3 row): still at most 1 missing
 * day of 28; already above 5% before (the penalty applies once); or a similar-stations forecast held
 * at the 60% cap (FR-83).
 */
const NOT_LOWER: Record<string, 'at_most_1_gap' | 'already_above_5_pct' | 'similar_cap'> = {
  'ST001 DIESEL': 'at_most_1_gap',
  'ST003 DIESEL': 'at_most_1_gap',
  'ST004 DIESEL': 'at_most_1_gap',
  'ST007 DIESEL': 'at_most_1_gap',
  'ST008 P95': 'at_most_1_gap',
  'ST011 DIESEL': 'at_most_1_gap',
  'ST016 DIESEL': 'at_most_1_gap',
  'ST012 DIESEL': 'already_above_5_pct',
  'ST013 P95': 'already_above_5_pct',
  'ST015 DIESEL': 'already_above_5_pct',
  'ST019 P95': 'already_above_5_pct',
  'ST020 P95': 'similar_cap',
};

let data: SampleData;
let engine: ForecastEngine;
let series: { stationId: string; fuel: string }[];
const normal = new Map<string, ForecastResult>();

const name = (s: { stationId: string; fuel: string }) => `${s.stationId} ${s.fuel}`;

async function forecastAll(
  from: SampleData,
  adapt: (i: NonNullable<ReturnType<typeof productionInput>>) => typeof i = (i) => i,
): Promise<Map<string, ForecastResult>> {
  const out = new Map<string, ForecastResult>();
  for (const s of series) {
    const input = productionInput(from, s.stationId, s.fuel, from.referenceDate, engine)!;
    out.set(name(s), await engine.forecast(adapt(input)));
  }
  return out;
}

beforeAll(async () => {
  data = loadSampleData();
  engine = boundEngine();
  series = data.stations.flatMap((s) =>
    data.fuels.flatMap((fuel) =>
      productionInput(data, s.id, fuel, data.referenceDate, engine)
        ? [{ stationId: s.id, fuel }]
        : [],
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

  it('lowers confidence wherever the 5% rule newly applies', () => {
    for (const s of series) {
      const newlyAbove =
        gaps(data, s) < GAP_DAYS_ABOVE_5_PCT && gaps(thinned, s) >= GAP_DAYS_ABOVE_5_PCT;
      if (newlyAbove)
        expect(run.get(name(s))!.overallConfidence, name(s)).toBeLessThan(
          normal.get(name(s))!.overallConfidence,
        );
    }
  });

  it('keeps confidence in exactly the 12 listed series, each for its reason', () => {
    const notLower = series
      .filter((s) => run.get(name(s))!.overallConfidence >= normal.get(name(s))!.overallConfidence)
      .map(name)
      .sort((a, b) => a.localeCompare(b));
    expect(notLower).toEqual(Object.keys(NOT_LOWER).sort((a, b) => a.localeCompare(b)));
    for (const s of series.filter((x) => name(x) in NOT_LOWER)) {
      const before = normal.get(name(s))!;
      const after = run.get(name(s))!;
      switch (NOT_LOWER[name(s)]) {
        case 'at_most_1_gap':
          expect(after.baseline, name(s)).toBe('own');
          expect(gaps(thinned, s), name(s)).toBeLessThan(GAP_DAYS_ABOVE_5_PCT);
          expect(after.confidenceNotes.reasons, name(s)).not.toContain('missing_sales_days');
          break;
        case 'already_above_5_pct':
          expect(after.baseline, name(s)).toBe('own');
          expect(gaps(data, s), name(s)).toBeGreaterThanOrEqual(GAP_DAYS_ABOVE_5_PCT);
          expect(before.confidenceNotes.reasons, name(s)).toContain('missing_sales_days');
          break;
        case 'similar_cap':
          expect([before.baseline, after.baseline], name(s)).toEqual([
            'similar_stations',
            'similar_stations',
          ]);
          expect([before.overallConfidence, after.overallConfidence], name(s)).toEqual([
            SIMILAR_STATIONS_CONFIDENCE_CAP_PCT,
            SIMILAR_STATIONS_CONFIDENCE_CAP_PCT,
          ]);
          break;
      }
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
