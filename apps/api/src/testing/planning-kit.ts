// Small planning inputs for the unit tests of the plan (P6-T5): one warehouse W1, tanker T1 and driver D1, the
// stations 10 km apart on a line, and every tank selling 2,400 L a day (100 L an hour).
import type { DistanceEntryRow } from '@venzini/contracts';
import type { Station } from '../data/data.types';
import type { TankForecast } from '../forecast/forecast.service';
import type { ResourceVersionRecord } from '../resources/resource.repository';
import type { PlanningInputs } from '../routing/planning-problem';

export const FC = [2400, 2400, 2400, 2400, 2400, 2400, 2400];

/** A station with the current level of each of its tanks (null = unknown). */
export function station(id: string, levels: Record<string, number | null>): Station {
  return {
    station_id: id,
    name: `Station ${id}`,
    latitude: 36.8,
    longitude: 10.1,
    region: 'Tunis North',
    window_open: '06:00',
    window_close: '18:30',
    serving_warehouse_id: 'W1',
    status: 'active',
    tanks: Object.entries(levels).map(([fuel_type_id, current_level_l]) => ({
      fuel_type_id,
      capacity_l: 30_000,
      safety_stock_l: 2000,
      current_level_l,
    })),
  };
}

const rows = (o: Record<string, boolean>) => Object.entries(o);

export function version(o: {
  tankers: Record<string, boolean>;
  drivers: Record<string, boolean>;
}): ResourceVersionRecord {
  return {
    resource_version_id: 'RV-1',
    delivery_day: '2026-11-03',
    version_no: 1,
    locked: false,
    saved_by: { id: 'u1', full_name: 'Test Dispatcher' },
    saved_at: '2026-11-02T07:00:00.000Z',
    tankers: rows(o.tankers).map(([tanker_id, available]) => ({ tanker_id, available })),
    drivers: rows(o.drivers).map(([driver_id, available]) => ({ driver_id, available })),
    stock: ['P95', 'DIESEL'].map((fuel_type_id, i) => ({
      warehouse_id: 'W1',
      fuel_type_id,
      fuel_display_order: i + 1,
      stock_l: 200_000,
    })),
  };
}

export function inputsOf(
  o: Pick<PlanningInputs, 'stations'> & Partial<PlanningInputs>,
): PlanningInputs {
  const points = ['W1', ...o.stations.map((s) => s.station_id)];
  const distances = points.flatMap((from, i) =>
    points.flatMap((to, j): DistanceEntryRow[] => {
      const km = Math.abs(i - j) * 10;
      return km === 0 ? [] : [{ from_point_id: from, to_point_id: to, km, minutes: km }];
    }),
  );
  return {
    day: '2026-11-03',
    firstDay: '2026-11-03',
    warehouses: [
      { warehouse_id: 'W1', name: 'One', latitude: 36.8, longitude: 10.1, status: 'active' },
    ],
    tankers: [
      {
        tanker_id: 'T1',
        capacity_l: 30_000,
        compartments: [10_000, 10_000, 10_000],
        consumption_l_per_km: 0.35,
        home_warehouse_id: 'W1',
        status: 'active',
      },
    ],
    drivers: [
      { driver_id: 'D1', full_name: 'Test Driver', home_warehouse_id: 'W1', status: 'active' },
    ],
    fuels: [
      { fuel_type_id: 'P95', name: 'Petrol 95' },
      { fuel_type_id: 'DIESEL', name: 'Diesel' },
    ],
    params: { unloadingBaseMin: 15, unloadingMinPer1000L: 3, fuelPriceUsdPerL: 0.9 },
    distances,
    resources: version({ tankers: { T1: true }, drivers: { D1: true } }),
    current: null,
    carriedOver: new Set(),
    ...o,
  };
}

/** A forecast for every tank, made from its own sales with a confidence of 90%. */
export const tankForecasts = (inputs: PlanningInputs): TankForecast[] =>
  inputs.stations.flatMap((s) =>
    s.tanks.map((t): TankForecast => ({
      stationId: s.station_id,
      fuelTypeId: t.fuel_type_id,
      forecastL: FC,
      forecastId: `FC-${s.station_id}-${t.fuel_type_id}`,
      modelVersion: 'fc-test',
      confidence: 90,
      baseline: 'own',
    })),
  );
