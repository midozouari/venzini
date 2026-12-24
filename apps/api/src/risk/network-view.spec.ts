// P5-T6 the API-09 answer builder (pure): the shown hours and the TPL-RISK-H sentences (boundary values),
// missing data (decision table: level known or not × forecast made or not, per tank), the KPIs of the day,
// the alert order and as_of. The scorer's tank risks are given directly.
import { Network, riskLevelFromHours, TEMPLATES } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import type { Station, TankRecord } from '../data/data.types';
import type { ResourceVersionRecord } from '../resources/resource.repository';
import type { TankRisk } from './engine/risk-scorer';
import {
  buildNetwork,
  highRiskReason,
  type NetworkInput,
  shownHours,
  tankKey,
} from './network-view';

const NOW = new Date('2026-11-02T09:30:00.000Z');
const READ = '2026-11-02T07:00:00.000Z';

function station(id: string, fuels: string[] = ['P95', 'DIESEL']): Station {
  return {
    station_id: id,
    name: `Station ${id}`,
    latitude: 36.8,
    longitude: 10.2,
    region: 'Tunis North',
    window_open: '06:00',
    window_close: '18:00',
    serving_warehouse_id: 'WH-RIV',
    status: 'active',
    tanks: fuels.map((f) => ({
      fuel_type_id: f,
      capacity_l: 20000,
      safety_stock_l: 3000,
      current_level_l: null,
    })),
  };
}

function tank(
  stationId: string,
  fuel: string,
  level: number | null,
  read: string | null = READ,
): TankRecord {
  return {
    station_id: stationId,
    fuel_type_id: fuel,
    capacity_l: 20000,
    safety_stock_l: 3000,
    current_level_l: level,
    level_updated_at: level === null ? null : read,
  };
}

function risk(stationId: string, fuel: string, hours: number | null): TankRisk {
  const level = hours === null ? 'low' : hours < 24 ? 'high' : hours <= 72 ? 'medium' : 'low';
  return {
    stationId,
    fuelTypeId: fuel,
    hoursToStockout: hours,
    riskLevel: level,
    needsFuel: false,
    refillL: 0,
  };
}

function input(over: Partial<NetworkInput> = {}): NetworkInput {
  return {
    day: '2026-11-03',
    now: NOW,
    stations: [station('ST001')],
    tanks: [tank('ST001', 'P95', 5000), tank('ST001', 'DIESEL', 6000)],
    fuelNames: new Map([
      ['P95', 'Petrol 95'],
      ['DIESEL', 'Diesel'],
    ]),
    noForecast: new Set(),
    risks: [risk('ST001', 'P95', 100), risk('ST001', 'DIESEL', null)],
    warehouses: [
      { warehouse_id: 'WH-RIV', name: 'Rives Depot', latitude: 36.79, longitude: 10.25 },
    ],
    activeTankerIds: ['T-01', 'T-02', 'T-03'],
    resources: null,
    planStatus: null,
    ...over,
  };
}

const build = (over: Partial<NetworkInput> = {}) => Network.parse(buildNetwork(input(over)));
const words = (s: string) => s.split(/\s+/).length;

describe('shownHours: rounded down to 0.1 h, never above the exact value', () => {
  it.each([
    [23.98, 23.9],
    [23.99999999995, 23.9],
    [24, 24],
    [2.3, 2.3],
    [0.3, 0.3],
    [14.44, 14.4],
    [0.04, 0],
    [0, 0],
    [72.05, 72],
  ])('%s h → %s', (exact, shown) => {
    expect(shownHours(exact)).toBe(shown);
    expect(shownHours(exact)).toBeLessThanOrEqual(exact);
  });
  it('the largest number below 24 is high risk and shows 23.9, never 24 (BR-26)', () => {
    const justBelow24 = 24 - 2 ** -48; // the next double down from 24 (spacing 2^-48 in [16, 32))
    expect(justBelow24).toBeLessThan(24);
    expect((justBelow24 + 24) / 2).toBe(24); // nothing lies between it and 24
    expect(riskLevelFromHours(justBelow24)).toBe('high');
    expect(shownHours(justBelow24)).toBe(23.9);
  });
});

describe('highRiskReason: TPL-RISK-H always true, under 25 words', () => {
  it.each([
    [0, 0, 'ST014 is high risk: the Diesel tank is empty.'],
    [-5, 0, 'ST014 is high risk: the Diesel tank is empty.'],
    [
      1,
      0.04,
      'ST014 is high risk: current Diesel stock covers less than 1 hour of forecast demand.',
    ],
    [
      40,
      0.999,
      'ST014 is high risk: current Diesel stock covers less than 1 hour of forecast demand.',
    ],
    [50, 1, 'ST014 is high risk: current Diesel stock covers 1 hour of forecast demand.'],
    [90, 1.99, 'ST014 is high risk: current Diesel stock covers 1 hour of forecast demand.'],
    [100, 2, 'ST014 is high risk: current Diesel stock covers 2 hours of forecast demand.'],
    [423, 14.44, 'ST014 is high risk: current Diesel stock covers 14 hours of forecast demand.'],
    [999, 23.98, 'ST014 is high risk: current Diesel stock covers 23 hours of forecast demand.'],
  ])('level %s L, %s h', (level, hours, sentence) => {
    const text = highRiskReason('ST014', 'Diesel', level, hours);
    expect(text).toBe(sentence);
    expect(words(text)).toBeLessThan(25);
  });

  it('the longest fuel name keeps every high-risk template under 25 words', () => {
    for (const id of ['TPL-RISK-H', 'TPL-RISK-H1', 'TPL-RISK-H0', 'TPL-RISK-HE'] as const) {
      const text = TEMPLATES[id]
        .replace('{station}', 'ST014')
        .replace('{fuel}', 'Petrol 95')
        .replace('{hours}', '23');
      expect(words(text), id).toBeLessThan(25);
    }
  });
});

describe('missing data: never hide a danger (decision table per tank)', () => {
  it('both levels known and forecast: data available, no data_unavailable item', () => {
    const n = build();
    expect(n.stations[0]).toMatchObject({ risk_level: 'low', data_available: true });
    expect(n.data_unavailable).toEqual([]);
  });

  it('no tank level at all: data unavailable, risk null, "No tank level"', () => {
    const n = build({
      tanks: [tank('ST001', 'P95', null), tank('ST001', 'DIESEL', null)],
      risks: [],
    });
    expect(n.stations[0]).toMatchObject({ risk_level: null, data_available: false });
    expect(n.stations[0]!.tanks.every((t) => t.level_pct === null && t.risk_level === null)).toBe(
      true,
    );
    expect(n.data_unavailable).toEqual([
      { station_id: 'ST001', code: 'ERR-DATA-01', reason: 'No tank level' },
    ]);
    expect(n.as_of).toBe(NOW.toISOString());
  });

  it('one level unknown: the known high risk stays, with its alert, and the fuel is named', () => {
    const n = build({
      tanks: [tank('ST001', 'P95', 400), tank('ST001', 'DIESEL', null)],
      risks: [risk('ST001', 'P95', 15.27)],
    });
    expect(n.stations[0]).toMatchObject({ risk_level: 'high', data_available: true });
    expect(n.stations[0]!.tanks[1]).toMatchObject({ current_level_l: null, risk_level: null });
    expect(n.alerts).toEqual([
      {
        station_id: 'ST001',
        fuel_type_id: 'P95',
        hours_to_stockout: 15.2,
        reason: 'ST001 is high risk: current Petrol 95 stock covers 15 hours of forecast demand.',
      },
    ]);
    expect(n.data_unavailable).toEqual([
      { station_id: 'ST001', code: 'ERR-DATA-01', reason: 'No Diesel tank level' },
    ]);
    expect(n.kpis.high_risk_stations).toBe(1);
  });

  it('one forecast not made: the same rule, with a reason about the forecast', () => {
    const n = build({
      noForecast: new Set([tankKey('ST001', 'DIESEL')]),
      risks: [risk('ST001', 'P95', 30)],
    });
    expect(n.stations[0]).toMatchObject({ risk_level: 'medium', data_available: true });
    expect(n.stations[0]!.tanks[1]).toMatchObject({
      current_level_l: 6000,
      level_pct: 30,
      risk_level: null,
      hours_to_stockout: null,
    });
    expect(n.data_unavailable[0]!.reason).toBe('No Diesel forecast');
  });

  it('no forecast for any tank: data unavailable, "No forecast"; the levels are still shown', () => {
    const n = build({
      noForecast: new Set([tankKey('ST001', 'P95'), tankKey('ST001', 'DIESEL')]),
      risks: [],
    });
    expect(n.stations[0]).toMatchObject({ risk_level: null, data_available: false });
    expect(n.stations[0]!.tanks.map((t) => t.current_level_l)).toEqual([5000, 6000]);
    expect(n.data_unavailable[0]!.reason).toBe('No forecast');
    expect(n.as_of).toBe(READ);
  });

  it('one level unknown and the other forecast not made: both named', () => {
    const n = build({
      tanks: [tank('ST001', 'P95', 5000), tank('ST001', 'DIESEL', null)],
      noForecast: new Set([tankKey('ST001', 'P95')]),
      risks: [],
    });
    expect(n.stations[0]).toMatchObject({ risk_level: null, data_available: false });
    expect(n.data_unavailable[0]!.reason).toBe('No Diesel tank level; no Petrol 95 forecast');
  });
});

describe('alerts and risk use the exact hours', () => {
  it('high-risk tanks only, shortest exact time first, even when the shown hours are equal', () => {
    const n = build({
      stations: [station('ST001'), station('ST002'), station('ST003')],
      tanks: ['ST001', 'ST002', 'ST003'].flatMap((s) => [
        tank(s, 'P95', 1000),
        tank(s, 'DIESEL', 1000),
      ]),
      risks: [
        risk('ST001', 'P95', 14.48),
        risk('ST001', 'DIESEL', 24),
        risk('ST002', 'P95', 14.41),
        risk('ST002', 'DIESEL', 23.98),
        risk('ST003', 'P95', 72.01),
        risk('ST003', 'DIESEL', null),
      ],
    });
    expect(n.alerts.map((a) => [a.station_id, a.fuel_type_id, a.hours_to_stockout])).toEqual([
      ['ST002', 'P95', 14.4],
      ['ST001', 'P95', 14.4],
      ['ST002', 'DIESEL', 23.9],
    ]);
    expect(n.stations.map((s) => s.risk_level)).toEqual(['high', 'high', 'low']);
    expect(n.stations[0]!.tanks[1]).toMatchObject({ risk_level: 'medium', hours_to_stockout: 24 });
    expect(n.stations[2]!.tanks[0]).toMatchObject({ risk_level: 'low', hours_to_stockout: 72 });
    expect(n.kpis.high_risk_stations).toBe(2);
  });

  it('an empty tank alerts at 0 hours with the empty-tank sentence', () => {
    const n = build({
      tanks: [tank('ST001', 'P95', 0), tank('ST001', 'DIESEL', 6000)],
      risks: [risk('ST001', 'P95', 0), risk('ST001', 'DIESEL', null)],
    });
    expect(n.alerts).toEqual([
      {
        station_id: 'ST001',
        fuel_type_id: 'P95',
        hours_to_stockout: 0,
        reason: 'ST001 is high risk: the Petrol 95 tank is empty.',
      },
    ]);
    expect(n.stations[0]!.tanks[0]!.level_pct).toBe(0);
  });
});

describe('as_of: the oldest reading shown', () => {
  it('takes the oldest known level reading, ignoring unknown levels', () => {
    const n = build({
      stations: [station('ST001'), station('ST002')],
      tanks: [
        tank('ST001', 'P95', 5000, '2026-11-02T07:00:00.000Z'),
        tank('ST001', 'DIESEL', 6000, '2026-11-01T22:15:00.000Z'),
        tank('ST002', 'P95', null),
        tank('ST002', 'DIESEL', 4000, '2026-11-02T06:00:00.000Z'),
      ],
      risks: [
        risk('ST001', 'P95', null),
        risk('ST001', 'DIESEL', null),
        risk('ST002', 'DIESEL', null),
      ],
    });
    expect(n.as_of).toBe('2026-11-01T22:15:00.000Z');
  });
});

describe('the KPIs of the day', () => {
  const version = (over: Partial<ResourceVersionRecord> = {}): ResourceVersionRecord => ({
    resource_version_id: 'RV-0193',
    delivery_day: '2026-11-03',
    version_no: 3,
    locked: false,
    saved_by: { id: 'u', full_name: 'Karim B.' },
    saved_at: READ,
    tankers: [
      { tanker_id: 'T-01', available: true },
      { tanker_id: 'T-02', available: false },
      { tanker_id: 'T-03', available: true },
      { tanker_id: 'T-09', available: true },
    ],
    drivers: [],
    stock: [
      { warehouse_id: 'WH-RIV', fuel_type_id: 'DIESEL', fuel_display_order: 2, stock_l: 480000 },
      { warehouse_id: 'WH-NOR', fuel_type_id: 'P95', fuel_display_order: 1, stock_l: 260000 },
      { warehouse_id: 'WH-RIV', fuel_type_id: 'P95', fuel_display_order: 1, stock_l: 320000 },
    ],
    ...over,
  });

  it('no resources and no plan: 0 available, the active tankers in total, no stock, plan null', () => {
    expect(build().kpis).toEqual({
      high_risk_stations: 0,
      tankers_available: 0,
      tankers_total: 3,
      warehouse_stock: [],
      plan_status: null,
    });
  });

  it('the version: available active tankers only, stock by warehouse then fuel order, the plan status', () => {
    const n = build({ resources: version(), planStatus: 'draft', day: '2026-11-05' });
    expect(n.delivery_day).toBe('2026-11-05');
    expect(n.kpis).toEqual({
      high_risk_stations: 0,
      tankers_available: 2,
      tankers_total: 3,
      warehouse_stock: [
        { warehouse_id: 'WH-NOR', fuel_type_id: 'P95', stock_l: 260000 },
        { warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: 320000 },
        { warehouse_id: 'WH-RIV', fuel_type_id: 'DIESEL', stock_l: 480000 },
      ],
      plan_status: 'draft',
    });
  });

  it('an unknown fuel ID is named by its ID', () => {
    const n = build({
      tanks: [tank('ST001', 'P95', 400), tank('ST001', 'DIESEL', null)],
      risks: [risk('ST001', 'P95', 3)],
      fuelNames: new Map(),
    });
    expect(n.alerts[0]!.reason).toBe(
      'ST001 is high risk: current P95 stock covers 3 hours of forecast demand.',
    );
    expect(n.data_unavailable[0]!.reason).toBe('No DIESEL tank level');
  });
});
