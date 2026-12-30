// P5-T4 the engine input of one tank, its input_version and its forecast_id (TBL-17, FR-83, NFR-13).
import { describe, expect, it } from 'vitest';
import { dailySales, plainWeek } from '../testing/forecast-input';
import { addDays } from './engine/stat/days';
import {
  buildInput,
  forecastId,
  type FuelData,
  type FuelTank,
  historyStart,
  inputVersion,
  isShortHistory,
} from './forecast-input';

const REF = '2026-11-02';
const tank = (stationId: string, region = 'Tunis Centre'): FuelTank => ({
  stationId,
  name: `Station ${stationId}`,
  region,
  servingWarehouseId: 'WH-RIV',
  capacityL: 18_000,
  levelL: 9_000,
});
const year = () => dailySales(historyStart(REF, 393), REF, () => 1000);

function fuelData(over: Partial<FuelData> = {}): FuelData {
  return {
    fuel: { id: 'P95', name: 'Petrol 95' },
    referenceDate: REF,
    historyDays: 393,
    tanks: [tank('ST001'), tank('ST002', 'Tunis South')],
    sales: new Map([
      ['ST001', year()],
      ['ST002', year()],
    ]),
    calendar: [],
    weather: new Map([
      ['Tunis Centre', plainWeek(REF)],
      ['Tunis South', plainWeek(REF)],
    ]),
    events: new Map(),
    pastWeather: new Map([['Tunis Centre', plainWeek(addDays(REF, -7))]]),
    pastEvents: new Map(),
    deliveries: new Map([['ST001', [{ date: '2026-10-20', litres: 8000 }]]]),
    ...over,
  };
}

describe('isShortHistory (FR-83)', () => {
  const lastDays = (n: number) => dailySales(addDays(REF, -(n - 1)), REF, () => 1000);
  it('13 of the last 28 days is short; 14 is not; older days do not count', () => {
    expect(isShortHistory(lastDays(13), REF)).toBe(true);
    expect(isShortHistory(lastDays(14), REF)).toBe(false);
    const old = dailySales('2026-01-01', '2026-03-31', () => 1000);
    expect(isShortHistory([...old, ...lastDays(13)], REF)).toBe(true);
  });
});

describe('buildInput', () => {
  it("passes the station's own data; no other station for a full history", () => {
    const input = buildInput(tank('ST001'), fuelData());
    expect(input).toMatchObject({
      stationId: 'ST001',
      fuelTypeId: 'P95',
      referenceDate: REF,
      capacityL: 18_000,
      similarStations: [],
      events: [],
      pastDeliveries: [{ date: '2026-10-20', litres: 8000 }],
    });
    expect(input.sales).toHaveLength(393);
    expect(input.weather).toHaveLength(7);
    expect(input.pastWeather).toHaveLength(7);
  });

  it('passes every other station of the fuel, marked same region or not, for a short history', () => {
    const data = fuelData({
      sales: new Map([
        ['ST001', dailySales(addDays(REF, -9), REF, () => 500)],
        ['ST002', year()],
      ]),
    });
    const input = buildInput(tank('ST001'), data);
    expect(input.similarStations.map((s) => [s.stationId, s.sameRegion, s.sales.length])).toEqual([
      ['ST002', false, 393],
    ]);
  });

  it("refuses a short history whose other stations' sales were not loaded", () => {
    const data = fuelData({ sales: new Map([['ST001', []]]) });
    expect(() => buildInput(tank('ST001'), data)).toThrow('Sales of ST002 are needed for ST001');
  });
});

describe('inputVersion and forecastId (TBL-17)', () => {
  const base = () => buildInput(tank('ST001'), fuelData());
  const version = (input = base(), station = 'Station ST001', fuel = 'Petrol 95') =>
    inputVersion(input, station, fuel, 'fc-auto-1.0.0');

  it('is 40 hex characters and the same for the same inputs', () => {
    expect(version()).toMatch(/^[0-9a-f]{40}$/);
    expect(version()).toBe(version());
  });

  it('changes with any sale, the weather, the names, the deliveries, the capacity or the engine', () => {
    const input = base();
    const changed = [
      version({
        ...input,
        sales: input.sales.map((s, i) => (i === 0 ? { ...s, litres: 1001 } : s)),
      }),
      version({ ...input, weather: input.weather.slice(0, 6) }),
      version(input, 'Another name'),
      version(input, 'Station ST001', 'Super'),
      version({ ...input, pastDeliveries: [] }),
      version({ ...input, pastWeather: [] }),
      inputVersion(input, 'Station ST001', 'Petrol 95', 'fc-auto-1.0.1'),
      version({ ...input, capacityL: 18_001 }),
    ];
    expect(new Set([version(), ...changed]).size).toBe(changed.length + 1);
  });

  it('forecast_id: FC-{yyyymmdd}-{station}-{8 hex}, at most 33 characters, per model and input', () => {
    const id = forecastId(REF, 'ST001', 'fc-stat-1.0.0', version());
    expect(id).toMatch(/^FC-20261102-ST001-[0-9a-f]{8}$/);
    expect(forecastId(REF, 'ABCDEFGHIJKL', 'fc-stat-1.0.0', version()).length).toBe(33);
    expect(forecastId(REF, 'ST001', 'fc-stat-1.0.1', version())).not.toBe(id);
    expect(forecastId(REF, 'ST001', 'fc-stat-1.0.0', version(base(), 'Other'))).not.toBe(id);
  });
});
