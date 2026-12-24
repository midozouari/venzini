// P5-T8 review fix (QA-P5-02, CQ-P5-09): TC-AI-01 builds its inputs with the backtest's `inputFor`
// (test/backtest/forecast-backtest.ts) from the sample data, the API with `buildInput` from what
// ForecastService loads out of the seeded PostgreSQL. The two inputs are not identical, by design:
// - the API passes the other stations' sales only for a short history (FR-83: the engine reads them only
//   then), in station ID order; `inputFor` always passes them, in region order;
// - the API passes the approved deliveries of the last 28 days; `inputFor` passes none, which the engine
//   ignores while the orders factor is neutral (docs/sdd-deviations.md, P5-T1 and P5-T8 rows).
// So this test checks what the engine reads: the same sales, weather, events, calendar and capacity, the
// same similar stations for a short history, and above all the same forecast (litres, band, confidence,
// uncertain reasons) for all 40 series, at the default reference date 02 Nov 2026 and at 05 Oct 2026, the
// first reference date of TC-AI-01. The data of each fuel and date is loaded once.
import type { ForecastEngine, ForecastInput } from '../../src/forecast/engine/forecast-engine';
import { buildInput, type FuelData } from '../../src/forecast/forecast-input';
import { ForecastService } from '../../src/forecast/forecast.service';
import { FORECAST_ENGINE } from '../../src/forecast/forecast.tokens';
import { beforeAll, describe, expect, it, vi } from 'vitest';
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

const bySimilarId = (i: ForecastInput) =>
  [...i.similarStations].sort((a, b) => a.stationId.localeCompare(b.stationId));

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
    test: inputFor(sample, stationId, fuel, ref, data.historyDays)!,
  };
};

describe('QA-P5-02: the API input and the TC-AI-01 input give the same forecast', () => {
  it('loads the 40 series at both reference dates', () => {
    expect(LATEST).toBe(sample.referenceDate);
    expect(FIRST_TC_AI_01).toBe('2026-10-05');
    for (const ref of [LATEST, FIRST_TC_AI_01])
      expect(
        FUELS.reduce((n, f) => n + loaded.get(`${ref}|${f}`)!.tanks.length, 0),
        ref,
      ).toBe(40);
  });

  it.each([LATEST, FIRST_TC_AI_01])(
    'every series at %s: litres, band, confidence and reasons are equal',
    async (ref) => {
      for (const fuel of FUELS)
        for (const tank of loaded.get(`${ref}|${fuel}`)!.tanks) {
          const { api, test } = inputs(ref, tank.stationId, fuel);
          expect(await engine.forecast(api), `${tank.stationId} ${fuel}`).toEqual(
            await engine.forecast(test),
          );
        }
    },
    120_000,
  );

  describe.each(SAMPLE)('%s %s: field by field', (stationId, fuel) => {
    it.each([LATEST, FIRST_TC_AI_01])('at %s', (ref) => {
      const { api, test } = inputs(ref, stationId, fuel);
      expect(api.referenceDate).toBe(ref);
      expect([api.stationId, api.fuelTypeId, api.capacityL]).toEqual([
        test.stationId,
        test.fuelTypeId,
        test.capacityL,
      ]);
      expect(api.sales).toEqual(test.sales);
      expect(api.weather).toEqual(test.weather);
      expect(api.events).toEqual(test.events);
      expect(api.calendar).toEqual(test.calendar);
      // The similar stations: the same, in another order, when the engine reads them (a short history);
      // the API passes none otherwise.
      if (api.similarStations.length > 0) expect(bySimilarId(api)).toEqual(bySimilarId(test));
      else expect(test.similarStations).toHaveLength(19);
      // Deliveries: only the API passes them; the engine ignores them while orders are neutral.
      expect(test.pastDeliveries).toEqual([]);
    });
  });

  it('the sample covers a short history and a tank with missing sales days', () => {
    const st020 = inputs(LATEST, 'ST020', 'P95').api;
    expect(st020.similarStations).toHaveLength(19);
    const st012 = inputs(LATEST, 'ST012', 'DIESEL').api;
    const window = new Set(st012.sales.filter((s) => s.date >= '2026-10-06').map((s) => s.date));
    expect(28 - window.size).toBeGreaterThanOrEqual(2);
    // At least one sample tank has deliveries in the API input, so the difference is really exercised.
    expect(SAMPLE.some(([s, f]) => inputs(LATEST, s, f).api.pastDeliveries.length > 0)).toBe(true);
  });
});
