// From the day's data to the routing engine's problem (API-11, SDD SEQ-02; docs/phase-6-api-plan.md).
// Pure: the snapshot is read by PlanningInputRepository, the forecasts by ForecastService.
//
// A later delivery day (Entry 119): the tank levels are only known now, so ALG-03 runs once, from the first
// forecast day. Its hours, risk levels and refills are the ones shown, equal to API-09. The routing counts
// the same hours from the start of the delivery day instead: they set the order, the risk levels of the
// objective and the stockout times. Hours below 0 mean the tank is already empty by then: always a
// stockout, and the tank that has been empty longest still comes first.
import { createHash } from 'node:crypto';
import {
  type DistanceEntryRow,
  FORECAST_DAYS,
  type PlanNotes,
  riskLevelFromHours,
} from '@venzini/contracts';
import type { DriverRecord, Station, TankerRecord, WarehouseRecord } from '../data/data.types';
import { minutesOf } from '../data/dates';
import { selectMatrix } from '../data/engine/select-matrix';
import { addDays } from '../forecast/engine/stat/days';
import type { TankForecast } from '../forecast/forecast.service';
import type { ResourceVersionRecord } from '../resources/resource.repository';
import { comparePriority } from '../risk/engine/alg03-risk-scorer';
import type { RiskScorer, StationPriority, TankRisk } from '../risk/engine/risk-scorer';
import { tankKey } from '../risk/network-view';
import { riskInputs } from '../risk/risk-inputs';
import type { RoutingMatrix, RoutingParams, RoutingProblem } from './engine/routing-types';

/** The current plan of the delivery day when the inputs were read; checked again before writing. */
export interface CurrentPlan {
  plan_id: string;
  version: number;
  status: 'draft' | 'edited' | 'partly_decided' | 'decided';
}

/** Everything a generation reads, from one snapshot of the database. */
export interface PlanningInputs {
  day: string;
  /** Day 1 of the forecasts: the latest sales date + 1. */
  firstDay: string;
  /** The active stations, in ID order. */
  stations: readonly Station[];
  /** The active warehouses, in ID order. */
  warehouses: readonly WarehouseRecord[];
  /** Every tanker and driver, whatever its status, in ID order. */
  tankers: readonly TankerRecord[];
  drivers: readonly DriverRecord[];
  fuels: readonly { fuel_type_id: string; name: string }[];
  params: RoutingParams;
  distances: readonly DistanceEntryRow[];
  /** The latest resource version of the day (FR-12); null when none was saved (ERR-PLAN-02). */
  resources: ResourceVersionRecord | null;
  current: CurrentPlan | null;
  /** Stations the decided plan of the day before left unserved (Eq. 16, FR-25). */
  carriedOver: ReadonlySet<string>;
}

/** The risk shown for a station and the tank that explains it, as API-09 counts them. */
export interface ShownRisk extends StationPriority {
  urgent: { fuelTypeId: string; levelL: number };
}

export interface PlanningProblem {
  problem: RoutingProblem;
  /** By station ID, for the ranked stations. */
  shown: ReadonlyMap<string, ShownRisk>;
  /** By tankKey, for every tank with a level and a forecast. */
  tankRisks: ReadonlyMap<string, TankRisk>;
  dataUnavailable: PlanNotes['data_unavailable'];
}

/** The last day a plan can be made for: the last of the 7 forecast days (Entry 119). */
export const lastPlanDay = (firstDay: string) => addDays(firstDay, FORECAST_DAYS - 1);

const DAY_MS = 86_400_000;
/** Hours from the start of forecast day 1 to the start of the delivery day. */
const hoursBefore = (inputs: PlanningInputs) =>
  ((Date.parse(inputs.day) - Date.parse(inputs.firstDay)) / DAY_MS) * 24;

/** Shortest time to stockout first; a tank that lasts the week comes last. */
function byHours(a: TankRisk, b: TankRisk): number {
  const [x, y] = [a.hoursToStockout ?? Infinity, b.hoursToStockout ?? Infinity];
  return x === y ? a.fuelTypeId.localeCompare(b.fuelTypeId) : x - y;
}

/** The road matrix of the points that have all their distances (ERR-DATA-02 for the others). */
function matrixOf(entries: readonly DistanceEntryRow[], pointIds: string[]): RoutingMatrix {
  const { pairs, missing } = selectMatrix(entries, pointIds);
  const left = new Set(missing.map((m) => m.point_id));
  const points = pointIds.filter((p) => !left.has(p));
  const at = new Map(points.map((p, i) => [p, i]));
  const grid = () => points.map(() => points.map(() => 0));
  const kmHundredths = grid();
  const minutes = grid();
  for (const p of pairs) {
    kmHundredths[at.get(p.from)!]![at.get(p.to)!] = Math.round(p.km * 100);
    minutes[at.get(p.from)!]![at.get(p.to)!] = p.minutes;
  }
  return { points, kmHundredths, minutes };
}

type MissingTank = PlanNotes['data_unavailable'][number]['missing'][number];

/** The tanks left out of the plan, one item per station (FR-14, ERR-DATA-01), as API-09 lists them. */
function unavailable(
  stations: readonly Station[],
  forecastOf: ReadonlyMap<string, readonly number[] | null>,
): PlanNotes['data_unavailable'] {
  return stations.flatMap((s) => {
    const missing = s.tanks.flatMap(({ fuel_type_id, current_level_l }): MissingTank[] => {
      if (current_level_l === null) return [{ fuel_type_id, what: 'tank_level' }];
      if (!forecastOf.get(tankKey(s.station_id, fuel_type_id)))
        return [{ fuel_type_id, what: 'forecast' }];
      return [];
    });
    return missing.length > 0
      ? [{ station_id: s.station_id, tank_count: s.tanks.length, missing }]
      : [];
  });
}

/** The available and active tankers, drivers and the stock of the active warehouses (FR-12). */
function dayResources(
  inputs: PlanningInputs,
  version: ResourceVersionRecord,
): Pick<RoutingProblem, 'warehouses' | 'tankers' | 'drivers'> {
  const tankers = new Set(version.tankers.filter((t) => t.available).map((t) => t.tanker_id));
  const drivers = new Set(version.drivers.filter((d) => d.available).map((d) => d.driver_id));
  return {
    warehouses: inputs.warehouses.map((w) => ({
      warehouseId: w.warehouse_id,
      stock: version.stock
        .filter((s) => s.warehouse_id === w.warehouse_id)
        .map((s) => ({ fuelTypeId: s.fuel_type_id, stockL: s.stock_l })),
    })),
    tankers: inputs.tankers
      .filter((t) => t.status === 'active' && tankers.has(t.tanker_id))
      .map((t) => ({
        tankerId: t.tanker_id,
        homeWarehouseId: t.home_warehouse_id,
        compartments: t.compartments.map((sizeL, i) => ({ position: i + 1, sizeL })),
        consumptionLPerKm: t.consumption_l_per_km,
      })),
    drivers: inputs.drivers
      .filter((d) => d.status === 'active' && drivers.has(d.driver_id))
      .map((d) => ({ driverId: d.driver_id, homeWarehouseId: d.home_warehouse_id })),
  };
}

export function planningProblem(
  inputs: PlanningInputs,
  version: ResourceVersionRecord,
  forecasts: readonly TankForecast[],
  scorer: RiskScorer,
): PlanningProblem {
  const forecastOf = new Map(
    forecasts.map((f) => [tankKey(f.stationId, f.fuelTypeId), f.forecastL]),
  );
  const stationOf = new Map(inputs.stations.map((s) => [s.station_id, s]));
  const tankOf = new Map(
    inputs.stations.flatMap((s) =>
      s.tanks.map((t) => [tankKey(s.station_id, t.fuel_type_id), t] as const),
    ),
  );
  const matrix = matrixOf(inputs.distances, [
    ...inputs.warehouses.map((w) => w.warehouse_id),
    ...inputs.stations.map((s) => s.station_id),
  ]);
  const km = new Map(inputs.distances.map((e) => [`${e.from_point_id}|${e.to_point_id}`, e.km]));
  /** From the station's serving warehouse; null when unknown (ERR-DATA-02). */
  const servingKm = (s: Station) => km.get(`${s.serving_warehouse_id}|${s.station_id}`) ?? null;

  const risk = scorer.score(
    riskInputs(
      inputs.stations,
      (station, fuel) => ({
        levelL: tankOf.get(tankKey(station, fuel))!.current_level_l,
        forecastL: forecastOf.get(tankKey(station, fuel)) ?? null,
      }),
      (s) => ({
        distanceKm: servingKm(s),
        carriedOver: inputs.carriedOver.has(s.station_id),
      }),
    ),
  );

  // The same order as ALG-03 on the first forecast day; on a later one, by the risk of that day (Eq. 16).
  const before = hoursBefore(inputs);
  const onDay = (hours: number | null) => (hours === null ? null : hours - before);
  const ranked = risk.ranking
    .map((shown) => {
      const hours = onDay(shown.hoursToStockout);
      return {
        shown,
        priority: { ...shown, hoursToStockout: hours, riskLevel: riskLevelFromHours(hours) },
        carriedOver: inputs.carriedOver.has(shown.stationId),
        distanceKm: servingKm(stationOf.get(shown.stationId)!),
      };
    })
    .sort(comparePriority)
    .map((c, i) => ({ ...c, rank: i + 1 }));

  const tanksOf = (stationId: string) => risk.tanks.filter((t) => t.stationId === stationId);
  return {
    problem: {
      stations: ranked.map(({ priority, rank }) => {
        const station = stationOf.get(priority.stationId)!;
        return {
          stationId: priority.stationId,
          rank,
          riskLevel: priority.riskLevel,
          hoursToStockout: priority.hoursToStockout,
          stockoutMin: priority.hoursToStockout === null ? null : priority.hoursToStockout * 60,
          windowOpenMin: minutesOf(station.window_open),
          windowCloseMin: minutesOf(station.window_close),
          fuels: tanksOf(priority.stationId)
            .filter((t) => t.refillL > 0)
            .map((t) => {
              const key = tankKey(t.stationId, t.fuelTypeId);
              const tank = tankOf.get(key)!;
              const hours = onDay(t.hoursToStockout);
              return {
                fuelTypeId: t.fuelTypeId,
                requestedL: t.refillL,
                hoursToStockout: hours,
                riskLevel: riskLevelFromHours(hours),
                levelL: tank.current_level_l!,
                capacityL: tank.capacity_l,
                safetyStockL: tank.safety_stock_l,
                forecastL: forecastOf.get(key)!,
              };
            }),
        };
      }),
      ...dayResources(inputs, version),
      matrix,
      params: inputs.params,
    },
    shown: new Map(
      ranked.map(({ shown, rank }) => {
        const urgent = tanksOf(shown.stationId).sort(byHours)[0]!;
        const { fuelTypeId } = urgent;
        const levelL = tankOf.get(tankKey(shown.stationId, fuelTypeId))!.current_level_l!;
        return [shown.stationId, { ...shown, rank, urgent: { fuelTypeId, levelL } }];
      }),
    ),
    tankRisks: new Map(risk.tanks.map((t) => [tankKey(t.stationId, t.fuelTypeId), t])),
    dataUnavailable: unavailable(inputs.stations, forecastOf),
  };
}

/**
 * TBL-18 data_version: a hash of the reference data and the history used. The history is covered by the
 * forecast IDs, which hash their own inputs; the day's resources have their own version.
 */
export function dataVersion(inputs: PlanningInputs, forecasts: readonly TankForecast[]): string {
  const { stations, warehouses, tankers, drivers, fuels, params, distances } = inputs;
  const ids = forecasts.map((f) => (f.forecastL ? f.forecastId : null));
  const sorted = [...distances].sort(
    (a, b) =>
      a.from_point_id.localeCompare(b.from_point_id) || a.to_point_id.localeCompare(b.to_point_id),
  );
  const data = { stations, warehouses, tankers, drivers, fuels, params, distances: sorted, ids };
  const hash = createHash('sha256').update(JSON.stringify(data)).digest('hex');
  return `dv-${hash.slice(0, 32)}`;
}
