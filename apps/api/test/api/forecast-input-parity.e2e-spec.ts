// QA-P5-02, CQ-P5-09 (closed in P9-T5): TC-AI-01 judges the bound engine with inputs made by the production
// buildInput from the sample data (test/ai/production-input.ts). This test proves that each of them is EQUAL,
// field by field, to what ForecastService loads out of the seeded PostgreSQL: sales, similar stations, weather
// and events (past ones too), calendar and deliveries, for all 40 series, at the default reference date
// 02 Nov 2026 and at 05 Oct 2026, the first reference date of TC-AI-01. The data of each fuel and date is
// loaded once. The backtest's own `inputFor` (no deliveries, similar stations always given) still gives the
// same fc-stat-1.0.0 forecast.
import type { ForecastEngine } from '../../src/forecast/engine/forecast-engine';
import { buildInput, type FuelData } from '../../src/forecast/forecast-input';
import { ForecastService } from '../../src/forecast/forecast.service';
import { FORECAST_ENGINE } from '../../src/forecast/forecast.tokens';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { inputAt } from '../../src/forecast/engine/auto/past-input';
import { statisticalForecast } from '../../src/forecast/engine/stat/statistical-engine';
import { productionInput } from '../ai/production-input';
import { inputFor, loadSampleData, type SampleData } from '../backtest/forecast-backtest';
import { REFERENCE_DATES } from '../ai/forecast-evaluation';
import { useApiSuite } from '../support/api-suite';

const suite = useApiSuite();
const LATEST = '2026-11-02';
const FIRST_TC_AI_01 = REFERENCE_DATES[0]!;
const FUELS = ['DIESEL', 'P95'] as const;
/** ST020 Petrol 95: short history (FR-83). ST012 Diesel: 3 of the last 28 days without sales. */
const SAMPLE = [
  ['ST020', 'P95'],
  ['ST012', 'DIESEL'],
  ['ST001', 'DIESEL'],
  ['ST014', 'P95'],
] as const;

type LoadFn = (fuel: FuelData['fuel'], ref: string, tanks: FuelData['tanks']) => Promise<FuelData>;

let engine: ForecastEngine;
let sample: SampleData;
/** The API's loaded data, by `${ref}|${fuel}`. */
const loaded = new Map<string, FuelData>();

beforeAll(async () => {
  const service = suite.app.get(ForecastService);
  engine = suite.app.get<ForecastEngine>(FORECAST_ENGINE, { strict: false });
  sample = loadSampleData();
  // API-19's bulk path at the default reference date gives the loaded data and the fuel's tanks.
  const make = vi.spyOn(service as never, 'make' as never) as unknown as {
    mock: { calls: [FuelData, unknown][] };
    mockRestore: () => void;
  };
  for (const fuel of FUELS) await service.totals({ level: 'network', fuel, stationLevel: true });
  const atLatest = make.mock.calls.map(([d]) => d);
  make.mockRestore();
  const load = (service as unknown as { load: LoadFn }).load.bind(service);
  for (const data of atLatest) {
    loaded.set(`${data.referenceDate}|${data.fuel.id}`, data);
    loaded.set(
      `${FIRST_TC_AI_01}|${data.fuel.id}`,
      await load(data.fuel, FIRST_TC_AI_01, data.tanks),
    );
  }
}, 120_000);

const inputs = (ref: string, stationId: string, fuel: string) => {
  const data = loaded.get(`${ref}|${fuel}`)!;
  const tank = data.tanks.find((t) => t.stationId === stationId)!;
  return {
    api: buildInput(tank, data),
    test: productionInput(sample, stationId, fuel, ref, engine)!,
    backtest: inputFor(sample, stationId, fuel, ref)!,
  };
};

describe('QA-P5-02: the API input and the TC-AI-01 input are the same', () => {
  it('loads the 40 series at both reference dates', () => {
    expect(LATEST).toBe(sample.referenceDate);
    expect(FIRST_TC_AI_01).toBe('2026-10-05');
    for (const ref of [LATEST, FIRST_TC_AI_01])
      expect(
        FUELS.reduce((n, f) => n + loaded.get(`${ref}|${f}`)!.tanks.length, 0),
        ref,
      ).toBe(40);
  });

  it.each([LATEST, FIRST_TC_AI_01])('every series at %s: the whole input is equal', (ref) => {
    for (const fuel of FUELS)
      for (const tank of loaded.get(`${ref}|${fuel}`)!.tanks) {
        const { api, test } = inputs(ref, tank.stationId, fuel);
        expect(api, `${tank.stationId} ${fuel}`).toEqual(test);
      }
  });

  it.each([LATEST, FIRST_TC_AI_01])(
    "every series at %s: the backtest's input gives the same fc-stat-1.0.0 forecast",
    (ref) => {
      for (const fuel of FUELS)
        for (const tank of loaded.get(`${ref}|${fuel}`)!.tanks) {
          const { api, backtest } = inputs(ref, tank.stationId, fuel);
          expect(
            statisticalForecast(inputAt(api, ref, 393)).result,
            `${tank.stationId} ${fuel}`,
          ).toEqual(statisticalForecast(backtest).result);
        }
    },
    120_000,
  );

  it('covers the past weather and events, a short history and a tank with missing sales days', () => {
    const st014 = inputs(LATEST, 'ST014', 'P95').api;
    expect([st014.pastWeather.length, st014.weather.length]).toEqual([84, 7]);
    expect(st014.pastEvents.length).toBeGreaterThan(0);
    expect(st014.sales[0]?.date).toBe('2025-08-11'); // 449 days up to 02 Nov 2026
    const st020 = inputs(LATEST, 'ST020', 'P95').api;
    expect(st020.similarStations).toHaveLength(19);
    const st012 = inputs(LATEST, 'ST012', 'DIESEL').api;
    const window = new Set(st012.sales.filter((s) => s.date >= '2026-10-06').map((s) => s.date));
    expect(28 - window.size).toBeGreaterThanOrEqual(2);
    // At least one sample tank has deliveries in the API input, so they are really compared.
    expect(SAMPLE.some(([s, f]) => inputs(LATEST, s, f).api.pastDeliveries.length > 0)).toBe(true);
  });
});
