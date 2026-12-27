// Small hand-made routing problems for the routing engine tests (P6-T1 to P6-T3). Points sit on a grid in
// km; the road distance between two points is the straight line (in hundredths of a km) and the driving time
// one minute per km, rounded up. Tanks are made so a full delivery always keeps the safety stock (BR-04,
// BR-05): the level is 1,000 L, the safety stock 500 L, there is room for the request and no demand.
import type { RiskLevel } from '@venzini/contracts';
import type {
  RoutingProblem,
  RoutingStation,
  RoutingTanker,
} from '../routing/engine/routing-types';

export interface KitFuel {
  fuel: string;
  litres: number;
  /** Hours to stockout of this tank; null = lasts the week. */
  hours?: number | null;
  /** Litres set by the manager (P7). */
  fixed?: number;
}

export interface KitStation {
  id: string;
  x: number;
  y: number;
  fuels: KitFuel[];
  /** Window in minutes from 00:00 (default 05:00–20:00). */
  open?: number;
  close?: number;
}

export interface KitWarehouse {
  id: string;
  x: number;
  y: number;
  stock: Record<string, number>;
}

export interface KitTanker {
  id: string;
  home: string;
  sizes: number[];
  consumption?: number | null;
}

export interface KitProblem {
  warehouses: KitWarehouse[];
  /** In priority order: rank 1 first. */
  stations: KitStation[];
  tankers: KitTanker[];
  /** Driver ID → home warehouse. */
  drivers: Record<string, string>;
  price?: number | null;
  /** Points left out of the distance matrix (ERR-DATA-02). */
  noDistances?: string[];
}

const riskOf = (hours: number | null): RiskLevel =>
  hours === null || hours > 72 ? 'low' : hours >= 24 ? 'medium' : 'high';

export function kitStation(s: KitStation, rank: number): RoutingStation {
  const hours = s.fuels.map((f) => f.hours ?? null);
  const known = hours.filter((h): h is number => h !== null);
  const min = known.length > 0 ? Math.min(...known) : null;
  return {
    stationId: s.id,
    rank,
    riskLevel: riskOf(min),
    hoursToStockout: min,
    stockoutMin: min === null ? null : min * 60,
    windowOpenMin: s.open ?? 5 * 60,
    windowCloseMin: s.close ?? 20 * 60,
    fuels: s.fuels.map((f) => ({
      fuelTypeId: f.fuel,
      requestedL: f.litres,
      ...(f.fixed !== undefined && { fixedL: f.fixed }),
      hoursToStockout: f.hours ?? null,
      riskLevel: riskOf(f.hours ?? null),
      levelL: 1000,
      capacityL: 1000 + f.litres + 10_000,
      safetyStockL: 500,
      forecastL: [0, 0, 0, 0, 0, 0, 0],
    })),
  };
}

export function kitTanker(t: KitTanker): RoutingTanker {
  return {
    tankerId: t.id,
    homeWarehouseId: t.home,
    compartments: t.sizes.map((sizeL, i) => ({ position: i + 1, sizeL })),
    consumptionLPerKm: t.consumption === undefined ? 0.35 : t.consumption,
  };
}

/** Builds the RoutingProblem; the matrix covers every point except `noDistances`. */
export function kitProblem(k: KitProblem): RoutingProblem {
  const left = new Set(k.noDistances ?? []);
  const points = [...k.warehouses, ...k.stations].filter((p) => !left.has(p.id));
  const km = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.round(Math.hypot(a.x - b.x, a.y - b.y) * 100);
  return {
    stations: k.stations.map(kitStation),
    warehouses: k.warehouses.map((w) => ({
      warehouseId: w.id,
      stock: Object.entries(w.stock).map(([fuelTypeId, stockL]) => ({ fuelTypeId, stockL })),
    })),
    tankers: k.tankers.map(kitTanker),
    drivers: Object.entries(k.drivers).map(([driverId, homeWarehouseId]) => ({
      driverId,
      homeWarehouseId,
    })),
    matrix: {
      points: points.map((p) => p.id),
      kmHundredths: points.map((a) => points.map((b) => km(a, b))),
      minutes: points.map((a) => points.map((b) => (a === b ? 0 : Math.ceil(km(a, b) / 100)))),
    },
    params: {
      unloadingBaseMin: 15,
      unloadingMinPer1000L: 3,
      fuelPriceUsdPerL: k.price === undefined ? 1.9 : k.price,
    },
  };
}

/** One warehouse W1 at the origin with plenty of stock, one tanker T1 (3 × 10,000 L) and its driver D1. */
export function oneDepot(stations: KitStation[], extra: Partial<KitProblem> = {}): KitProblem {
  return {
    warehouses: [{ id: 'W1', x: 0, y: 0, stock: { P95: 1_000_000, DIESEL: 1_000_000 } }],
    stations,
    tankers: [{ id: 'T1', home: 'W1', sizes: [10_000, 10_000, 10_000] }],
    drivers: { D1: 'W1' },
    ...extra,
  };
}
