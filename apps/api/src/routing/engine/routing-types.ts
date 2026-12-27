// Inputs and outputs of the routing engine (MOD-ROUTE, ALG-04, SDD 5.9.4) and of the PlanValidator.
// Plain JSON only (arrays and objects, no Map, class or function), so the worker thread receives and returns
// them unchanged (SDD 5.10.2).
//
// Units, chosen so every sum is exact whatever the order (NFR-13):
// - times: whole minutes from 00:00 local time (Africa/Tunis) on the delivery day; the service turns them
//   into ISO times. A trip may end after midnight (BR-23): the minutes simply go past 1440;
// - distances: whole hundredths of a km (the distance matrix has 2 decimals, TBL-25);
// - litres: whole litres; delivered quantities are multiples of 100 L (TBL-21 CHECK).
import type { RiskLevel } from '@venzini/contracts';
import type { Cost } from '../../cost/engine/cost-calculator';

/** One requested fuel of a station, or one whose litres the manager set: the ALG-03 values of its tank. */
export interface FuelRequest {
  fuelTypeId: string;
  /** Eq. 17 refill (BR-04, multiple of 100 L); above 0, except for a fuel with fixedL. */
  requestedL: number;
  /**
   * Litres the manager set (FR-59, P7): delivered exactly, whatever the request, or not at all; 0 = the fuel
   * is not delivered. Any whole number (FR-58). Left out for every other fuel.
   */
  fixedL?: number;
  /** Eq. 14, from the start of day 1; null when the tank lasts the 7 days. */
  hoursToStockout: number | null;
  riskLevel: RiskLevel;
  // The tank itself. The planner never reads these; the PlanValidator checks BR-04 and BR-05 with them.
  levelL: number;
  capacityL: number;
  safetyStockL: number;
  /** The 7 forecast values, day 1 first. */
  forecastL: readonly number[];
}

/** One station of the ALG-03 ranking (FR-25). */
export interface RoutingStation {
  stationId: string;
  /** 1 = most urgent (Eq. 16). */
  rank: number;
  riskLevel: RiskLevel;
  hoursToStockout: number | null;
  /**
   * The station's stockout time in minutes from the delivery day's 00:00 (SDD 5.9.6: the start of day 1 plus
   * the hours to stockout); null when no tank runs dry in the 7 days. Used by the objective (Eq. 23).
   */
  stockoutMin: number | null;
  /** Delivery window (BR-07, Eq. 20): an arrival must fall between open and close, both included. */
  windowOpenMin: number;
  windowCloseMin: number;
  fuels: readonly FuelRequest[];
}

export interface RoutingWarehouse {
  warehouseId: string;
  /** The day's stock per fuel (TBL-14, BR-08). A fuel left out has no stock. */
  stock: readonly { fuelTypeId: string; stockL: number }[];
}

/** An available tanker (TBL-08, TBL-09, TBL-12). */
export interface RoutingTanker {
  tankerId: string;
  homeWarehouseId: string;
  compartments: readonly { position: number; sizeL: number }[];
  /** Litres per km; null when missing (ERR-DATA-03: the route is still planned, its cost left empty). */
  consumptionLPerKm: number | null;
}

/** An available driver (TBL-10, TBL-13). */
export interface RoutingDriver {
  driverId: string;
  homeWarehouseId: string;
}

/**
 * Road distances and driving times (ALG-09, IF-DIST) between every ordered pair of `points`. A station that
 * is not in `points` has no distances (ERR-DATA-02): it is listed as unserved with `no_distance`.
 */
export interface RoutingMatrix {
  points: readonly string[];
  kmHundredths: readonly (readonly number[])[];
  minutes: readonly (readonly number[])[];
}

/** TBL-26 parameters read when the plan is made (D-20). */
export interface RoutingParams {
  /** Eq. 21: unloading = unloadingBaseMin + unloadingMinPer1000L × litres ÷ 1000 minutes, rounded up. */
  unloadingBaseMin: number;
  unloadingMinPer1000L: number;
  /** Eq. 26; null when missing (ERR-DATA-03). */
  fuelPriceUsdPerL: number | null;
}

export interface RoutingProblem {
  stations: readonly RoutingStation[];
  warehouses: readonly RoutingWarehouse[];
  tankers: readonly RoutingTanker[];
  drivers: readonly RoutingDriver[];
  matrix: RoutingMatrix;
  params: RoutingParams;
}

/** FR-39, ERR-PLAN-01: what is missing, named. */
export type MissingResource =
  | 'tankers' // no available tanker
  | 'drivers' // no available driver
  | 'pairs' // tankers and drivers, but never at the same warehouse (FR-35)
  | 'stock' // no warehouse has 100 L of any needed fuel
  | 'pair_and_stock'; // no single warehouse has both a tanker-driver pair and stock of a needed fuel

export interface StopQuantityResult {
  fuelTypeId: string;
  requestedL: number;
  /**
   * Given: Eq. 17, reduced by BR-08 (stock) and BR-06 (the size cap); > 0, a multiple of 100 L. With fixedL,
   * exactly those litres: a fuel set to 0 keeps its row at a stop that delivers another fuel.
   */
  litres: number;
}

export interface PlannedStop {
  stationId: string;
  /** 1-based. */
  order: number;
  arrivalMin: number;
  /** Minutes waited before the window opened (Eq. 20) that moving the departure could not remove. */
  waitMin: number;
  /** Eq. 21, rounded up to the minute. */
  unloadMin: number;
  quantities: readonly StopQuantityResult[];
}

export interface PlannedSegment {
  from: string;
  to: string;
  kmHundredths: number;
  minutes: number;
}

export interface PlannedCompartment {
  position: number;
  sizeL: number;
  fuelTypeId: string | null;
  litres: number;
}

/** One trip of the plan: a tanker makes at most two (BR-23). */
export interface TripRef {
  tankerId: string;
  tripNo: 1 | 2;
}

export interface PlannedRoute {
  tankerId: string;
  tripNo: 1 | 2;
  driverId: string;
  warehouseId: string;
  departureMin: number;
  returnMin: number;
  /** Return leg included (BR-25). */
  kmHundredths: number;
  /** returnMin − departureMin = driving + unloading + waiting. */
  minutes: number;
  litres: number;
  segments: readonly PlannedSegment[];
  compartments: readonly PlannedCompartment[];
  stops: readonly PlannedStop[];
  /** Eq. 26; null when the price or this tanker's consumption is missing (ERR-DATA-03). */
  cost: Cost | null;
}

/**
 * Why a fuel is off the plan, from the last try (FR-38, docs/sdd-deviations.md P6-T2); the sentence comes from
 * MOD-EXPL (TPL-UNS-01).
 */
export type UnservedReason =
  | { code: 'no_distance' }
  | { code: 'no_stock'; warehouseId: string | null }
  /** The manager set the litres to 0 (FR-58), and the station has no other fuel to receive. */
  | { code: 'set_to_zero' }
  /** Fixed litres only: no warehouse has them all; never stored, the re-plan is refused (ERR-PLAN-03). */
  | { code: 'short_stock' }
  | { code: 'no_pair'; warehouseId: string }
  | { code: 'capacity'; warehouseId: string; needL: number; maxFreeL: number }
  | { code: 'compartments'; warehouseId: string }
  | { code: 'window'; warehouseId: string }
  | { code: 'depot_close'; warehouseId: string };

export type UnservedCode = UnservedReason['code'];

export interface UnservedFuel {
  stationId: string;
  fuelTypeId: string;
  reason: UnservedReason;
}

/** TPL-FB-01: the fuel comes from `warehouseId` because `nearestWarehouseId` has none of it left. */
export interface FallbackFuel {
  stationId: string;
  fuelTypeId: string;
  warehouseId: string;
  nearestWarehouseId: string;
}

export interface RoutingResult {
  /** By tanker ID, then trip number. A new plan has no empty trip; an edit can leave one (P7). */
  routes: readonly PlannedRoute[];
  /** One row per station and requested fuel that gets nothing, by station then fuel. */
  unserved: readonly UnservedFuel[];
  fallbacks: readonly FallbackFuel[];
  /** Available tankers without a driver of their warehouse (FR-35: "no driver"). */
  unpairedTankers: readonly string[];
  totals: { kmHundredths: number; minutes: number; litres: number };
  /** Eq. 27; null when a route cost is missing. */
  cost: Cost | null;
  /**
   * ERR-DATA-03 when the price or the consumption of a planned tanker is missing (SDD 5.9.5). For the
   * PlanValidator, which finds it again by itself; plan.notes names what is missing.
   */
  costFlag: 'ERR-DATA-03' | null;
  /**
   * Candidates checked (one insertion position, move or rebuild of a shake = one evaluation), and whether
   * shouldStop() stopped the search (false when the evaluation budget did).
   */
  stats: { evaluations: number; timeLimited: boolean };
}

export type PlanOutcome =
  | { kind: 'missing'; missing: readonly MissingResource[] }
  | { kind: 'plan'; result: RoutingResult };
