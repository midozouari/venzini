// P5-T7 TC-AI-01 (SRS 16.3, SDD 8.2): forecast accuracy on the held-back sample data, in pnpm test so CI
// fails when a gate breaks. Held back: 06 Oct to 02 Nov 2026, all 40 series, as 4 weekly forecasts, each
// from the sales up to its own reference date. Gates: MAPE ≤ 15%, |bias| ≤ 5%, 80% band coverage ≥ 75%
// (metric definitions: docs/forecast-backtest.md). The data is generated: this proves the pipeline works,
// not real-world accuracy (docs/ai-evaluation.md). The result is written to coverage/ai-evaluation.json
// for the CI run summary (scripts/coverage-summary.mjs).
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HISTORY_END, HOLDOUT_START } from '@venzini/sample-data/dataset';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ForecastEngine } from '../../src/forecast/engine/forecast-engine';
import { addDays } from '../../src/forecast/engine/stat/days';
import { ChoosingForecastEngine } from '../../src/forecast/engine/auto/choosing-engine';
import { loadSampleData, type SampleData } from '../backtest/forecast-backtest';
import {
  boundEngine,
  evaluate,
  expectedDays,
  GATES,
  REFERENCE_DATES,
  scores,
  type EvalPoint,
  type Scores,
} from './forecast-evaluation';
import { productionInput } from './production-input';

/** Every sales record of the 40 series from 06 Oct to 02 Nov 2026 (ST020 Petrol 95 sells from 24 Oct). */
const HELD_BACK_DAYS = 1079;

let data: SampleData;
let engine: ForecastEngine;
let points: EvalPoint[];
let result: Scores;

beforeAll(async () => {
  data = loadSampleData();
  engine = boundEngine();
  points = await evaluate(engine, data);
  result = scores(points);
  const out = resolve(__dirname, '../../coverage');
  mkdirSync(out, { recursive: true });
  writeFileSync(
    resolve(out, 'ai-evaluation.json'),
    `${JSON.stringify({ modelVersion: engine.modelVersion, ...result, gates: GATES }, null, 2)}\n`,
  );
}, 120_000);

/** The sample data with every sale after `ref` changed: doubled, or removed. */
function changedAfter(ref: string, change: 'double' | 'remove'): SampleData {
  const sales = new Map(
    [...data.sales].map(([k, list]) => [
      k,
      list.flatMap((s) => {
        if (s.date <= ref) return [s];
        return change === 'double' ? [{ date: s.date, litres: 2 * s.litres + 1 }] : [];
      }),
    ]),
  );
  return {
    ...data,
    sales,
    salesByDay: new Map([...sales].map(([k, v]) => [k, new Map(v.map((s) => [s.date, s.litres]))])),
  };
}

describe('TC-AI-01: forecast accuracy on the held-back sample data', () => {
  it('evaluates the engine ForecastModule binds to FORECAST_ENGINE (fc-auto-1.0.0 since Phase 9)', () => {
    // Every gate below judges the engine named here.
    expect(engine).toBeInstanceOf(ChoosingForecastEngine);
    expect(engine.modelVersion).toBe('fc-auto-1.0.0');
    // Both of its forecasts are really judged: some weeks by the model, the others by the formula.
    expect(new Set(points.map((p) => p.version))).toEqual(
      new Set(['fc-stat-1.0.0', 'fc-ml-1.0.0']),
    );
  });

  it('holds back 06 Oct to 02 Nov 2026 as 4 weekly forecasts of all 40 series', () => {
    expect(REFERENCE_DATES).toEqual(['2026-10-05', '2026-10-12', '2026-10-19', '2026-10-26']);
    expect(addDays(REFERENCE_DATES[0]!, 1)).toBe(HOLDOUT_START);
    expect(addDays(REFERENCE_DATES.at(-1)!, 7)).toBe(HISTORY_END);
    expect(data.referenceDate).toBe(HISTORY_END);
    expect(new Set(points.map((p) => `${p.stationId} ${p.fuel}`)).size).toBe(40);
    expect(points.every((p) => p.date >= HOLDOUT_START && p.date <= HISTORY_END)).toBe(true);
  });

  it('scores every held-back sale exactly once, so it never passes on missing data', () => {
    expect(points).toHaveLength(HELD_BACK_DAYS);
    expect(expectedDays(data)).toBe(HELD_BACK_DAYS);
    expect(new Set(points.map((p) => `${p.stationId} ${p.fuel} ${p.date}`)).size).toBe(
      HELD_BACK_DAYS,
    );
    expect(points.every((p) => p.actual > 0)).toBe(true);
  });

  it('a forecast never sees a sale after its reference date: changing them changes nothing', async () => {
    for (const ref of REFERENCE_DATES) {
      const doubled = changedAfter(ref, 'double');
      const removed = changedAfter(ref, 'remove');
      for (const s of data.stations)
        for (const fuel of data.fuels) {
          const original = productionInput(data, s.id, fuel, ref, engine);
          if (!original) continue;
          const expected = await engine.forecast(original);
          for (const changed of [doubled, removed]) {
            const input = productionInput(changed, s.id, fuel, ref, engine)!;
            expect(await engine.forecast(input), `${s.id} ${fuel} ${ref}`).toEqual(expected);
          }
        }
    }
  }, 120_000);

  it(`MAPE ≤ ${GATES.mapeMax}%`, () => {
    expect(result.mape).toBeLessThanOrEqual(GATES.mapeMax);
  });

  it(`|bias| ≤ ${GATES.absBiasMax}%`, () => {
    expect(Math.abs(result.bias)).toBeLessThanOrEqual(GATES.absBiasMax);
  });

  it(`80% band coverage ≥ ${GATES.coverageMin}%`, () => {
    expect(result.coverage).toBeGreaterThanOrEqual(GATES.coverageMin);
  });
});
