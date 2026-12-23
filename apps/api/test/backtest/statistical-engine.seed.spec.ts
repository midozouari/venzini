// P5-T3: the reusable engine rules (src/testing/forecast-engine-rules.ts) on every seeded station–fuel
// series at the default reference date, 02 Nov 2026. Reads the seed's tables, never the generator's truth.
import { beforeAll, describe, expect, it } from 'vitest';
import { StatisticalForecastEngine } from '../../src/forecast/engine/stat/statistical-engine';
import type { ForecastInput } from '../../src/forecast/engine/forecast-engine';
import { forecastRuleViolations } from '../../src/testing/forecast-engine-rules';
import { inputFor, loadSampleData, type SampleData } from './forecast-backtest';

const engine = new StatisticalForecastEngine();
let data: SampleData;
let inputs: ForecastInput[];

beforeAll(() => {
  data = loadSampleData();
  inputs = data.stations.flatMap((s) =>
    data.fuels.flatMap((fuel) => inputFor(data, s.id, fuel, data.referenceDate) ?? []),
  );
}, 60_000);

describe('fc-stat-1.0.0 on the seeded data', () => {
  it('forecasts all 40 series from 02 Nov 2026', () => {
    expect(data.referenceDate).toBe('2026-11-02');
    expect(inputs).toHaveLength(40);
  });

  it('keeps every engine rule on each series', async () => {
    for (const input of inputs) {
      const result = await engine.forecast(input);
      const series = `${input.stationId} ${input.fuelTypeId}`;
      expect(forecastRuleViolations(engine, input, result), series).toEqual([]);
    }
  });

  it('gives the same output for the same input (NFR-13)', async () => {
    for (const input of inputs) {
      expect(await new StatisticalForecastEngine().forecast(input)).toEqual(
        await engine.forecast(input),
      );
    }
  });
});
