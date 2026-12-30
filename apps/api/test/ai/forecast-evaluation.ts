// P5-T7 TC-AI-01 and TC-AI-01b (SRS 16.3, SDD 8.1 and 8.2): the forecast evaluation on the held-back sample
// data. It judges the engine ForecastModule binds to FORECAST_ENGINE, with the inputs of the production
// buildInput (production-input.ts). It reuses the backtest's metric definitions
// (test/backtest/forecast-backtest.ts, docs/forecast-backtest.md) and reads the seed's tables only, never
// the generator's truth. Shared by the gated tests (tc-ai-01-*.spec.ts) and the report
// (run-ai-evaluation.ts).
import 'reflect-metadata';
import { HISTORY_END, HOLDOUT_DAYS, HOLDOUT_START } from '@venzini/sample-data/dataset';
import type { SalesDay } from '../../src/data/data.types';
import type { ForecastEngine, ForecastInput } from '../../src/forecast/engine/forecast-engine';
import { addDays } from '../../src/forecast/engine/stat/days';
import { ForecastModule } from '../../src/forecast/forecast.module';
import { FORECAST_ENGINE } from '../../src/forecast/forecast.tokens';
import { envSchema } from '../../src/core/config/config.schema';
import { productionInput } from './production-input';
import { errorMetrics, type SampleData } from '../backtest/forecast-backtest';

/** TC-AI-01 thresholds (SRS 16.3): MAPE ≤ 15%, |bias| ≤ 5%, 80% band coverage ≥ 75%. */
export const GATES = { mapeMax: 15, absBiasMax: 5, coverageMin: 75 } as const;

/** The held-back period: 4 weekly forecasts, the last one ending on the latest sales day (SDD 8.2). */
export const WEEKS = HOLDOUT_DAYS / 7;

/** The reference dates of the 4 weekly forecasts, oldest first: 05, 12, 19 and 26 Oct 2026. */
export const REFERENCE_DATES: readonly string[] = Array.from({ length: WEEKS }, (_, i) =>
  addDays(HISTORY_END, -7 * (WEEKS - i)),
);

type EngineFactory = (config: { forecastEngine: string }) => ForecastEngine;

/** The engine ForecastModule binds to FORECAST_ENGINE with the default setting, from the module's metadata. */
export function boundEngine(): ForecastEngine {
  const providers = Reflect.getMetadata('providers', ForecastModule) as unknown[];
  const binding = providers.find(
    (p): p is { provide: symbol; useFactory: EngineFactory } =>
      typeof p === 'object' &&
      p !== null &&
      (p as { provide?: unknown }).provide === FORECAST_ENGINE,
  );
  if (!binding) throw new Error('ForecastModule binds nothing to FORECAST_ENGINE');
  return binding.useFactory({ forecastEngine: envSchema.shape.FORECAST_ENGINE.parse(undefined) });
}

/** One held-back day of one series: the actual sale and the forecast made before it. */
export interface EvalPoint {
  week: number;
  stationId: string;
  region: string;
  fuel: string;
  date: string;
  actual: number;
  litres: number;
  low: number;
  high: number;
  /** The version really used. */
  version: string;
}

/** The forecast input with no weather: every target day explicitly missing (ERR-AI-02). */
export const withoutWeather = (input: ForecastInput): ForecastInput => ({
  ...input,
  weather: input.weather.map((w) => ({
    date: w.date,
    available: false,
    code: 'ERR-AI-02',
    input: 'weather',
  })),
});

export interface EvalOptions {
  /** Change the input before forecasting (the no-weather report). */
  adapt?: (input: ForecastInput) => ForecastInput;
}

const key = (a: string, b: string) => `${a}|${b}`;

/**
 * Every held-back day with a sale, forecast by `engine` from its own week's reference date: week w
 * (1 to 4) forecasts the 7 days after REFERENCE_DATES[w − 1], from the sales up to that date only.
 */
export async function evaluate(
  engine: ForecastEngine,
  data: SampleData,
  options: EvalOptions = {},
): Promise<EvalPoint[]> {
  const points: EvalPoint[] = [];
  for (const [i, ref] of REFERENCE_DATES.entries()) {
    for (const s of data.stations) {
      for (const fuel of data.fuels) {
        const built = productionInput(data, s.id, fuel, ref, engine);
        if (!built) continue;
        const input = options.adapt ? options.adapt(built) : built;
        const result = await engine.forecast(input);
        const actuals = data.salesByDay.get(key(s.id, fuel));
        for (const day of result.daily) {
          const actual = actuals?.get(day.date);
          if (actual === undefined) continue;
          points.push({
            week: i + 1,
            stationId: s.id,
            region: s.region,
            fuel,
            date: day.date,
            actual,
            litres: day.litres,
            low: day.bandLow,
            high: day.bandHigh,
            version: result.modelVersion,
          });
        }
      }
    }
  }
  return points;
}

/** The days TC-AI-01 must score: every sales record of an active station's tank in the held-back period. */
export function expectedDays(data: SampleData): number {
  let n = 0;
  for (const s of data.stations)
    for (const fuel of data.fuels) {
      if (!data.capacity.has(key(s.id, fuel))) continue;
      for (const day of data.salesByDay.get(key(s.id, fuel))?.keys() ?? [])
        if (day >= HOLDOUT_START && day <= HISTORY_END) n += 1;
    }
  return n;
}

export interface Scores {
  n: number;
  /** Mean of |F − A| ÷ A, in %. */
  mape: number;
  /** Σ(F − A) ÷ ΣA, in % (positive = forecasts too high). */
  bias: number;
  /** Share of actual sales inside the 80% band [low, high], bounds included, in %. */
  coverage: number;
}

export function scores(points: readonly EvalPoint[]): Scores {
  const m = errorMetrics(points.map((p) => ({ actual: p.actual, forecast: p.litres })));
  const inside = points.filter((p) => p.actual >= p.low && p.actual <= p.high).length;
  return { ...m, coverage: points.length === 0 ? Number.NaN : (100 * inside) / points.length };
}

/** The gates a result breaks; empty when it passes. */
export function brokenGates(s: Scores): string[] {
  return [
    ...(s.mape <= GATES.mapeMax ? [] : [`MAPE ${s.mape.toFixed(2)}% > ${GATES.mapeMax}%`]),
    ...(Math.abs(s.bias) <= GATES.absBiasMax
      ? []
      : [`|bias| ${Math.abs(s.bias).toFixed(2)}% > ${GATES.absBiasMax}%`]),
    ...(s.coverage >= GATES.coverageMin
      ? []
      : [`coverage ${s.coverage.toFixed(2)}% < ${GATES.coverageMin}%`]),
  ];
}

/** Scores per group (fuel, region, series), sorted by the group name. */
export function scoresBy(
  points: readonly EvalPoint[],
  group: (p: EvalPoint) => string,
): [string, Scores][] {
  const groups = new Map<string, EvalPoint[]>();
  for (const p of points) {
    const list = groups.get(group(p)) ?? [];
    list.push(p);
    groups.set(group(p), list);
  }
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, list]): [string, Scores] => [name, scores(list)]);
}

/** Mulberry32: the same seed always removes the same days (TC-AI-01b). */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** TC-AI-01b: the fixed seed of the removed sales days. */
export const THINNING_SEED = 42;

/**
 * The sample data with 10% of every series' sales records up to `ref` removed (rounded), chosen with
 * THINNING_SEED; the series are visited in a fixed order, so the same days go every run.
 */
export function withoutTenPercent(data: SampleData, ref: string): SampleData {
  const next = seeded(THINNING_SEED);
  const sales = new Map<string, SalesDay[]>();
  for (const k of [...data.sales.keys()].sort((a, b) => a.localeCompare(b))) {
    const list = data.sales.get(k) ?? [];
    const known = list.filter((s) => s.date <= ref);
    const order = known.map((s) => s.date);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    const removed = new Set(order.slice(0, Math.round(known.length / 10)));
    sales.set(
      k,
      list.filter((s) => !removed.has(s.date)),
    );
  }
  return {
    ...data,
    sales,
    salesByDay: new Map([...sales].map(([k, v]) => [k, new Map(v.map((s) => [s.date, s.litres]))])),
  };
}

/** Days of the 28 up to `ref` without a sales record for the series (the engine's g, Eq. 9). */
export function gapDays(data: SampleData, stationId: string, fuel: string, ref: string): number {
  const days = data.salesByDay.get(key(stationId, fuel));
  let missing = 0;
  for (let i = 0; i < 28; i++) if (!days?.has(addDays(ref, -i))) missing += 1;
  return missing;
}
