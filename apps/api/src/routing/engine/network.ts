// The routing problem as the planner reads it: every list sorted by ID at the start, so the plan never
// depends on the order of the input (NFR-13), and the distance matrix indexed by point ID.
import type {
  FuelRequest,
  RoutingDriver,
  RoutingProblem,
  RoutingStation,
  RoutingTanker,
  RoutingWarehouse,
} from './routing-types';

/** BR-23, SDD 5.9.4: the depot opens at 05:00 and closes at 22:00; reloading takes 30 minutes. */
export const DEPOT_OPEN_MIN = 5 * 60;
export const DEPOT_CLOSE_MIN = 22 * 60;
export const RELOAD_MIN = 30;
/** TBL-21: delivered quantities are whole 100 L. */
export const LITRE_STEP = 100;

export const byText = (a: string, b: string) => a.localeCompare(b);

/** The litres to deliver: those the manager fixed (P7), or else the request of Eq. 17. */
export const wantedL = (f: FuelRequest) => f.fixedL ?? f.requestedL;

/** The fuels whose litres the manager fixed above 0: delivered whole or not at all. */
export const fixedFuels = (s: RoutingStation) => s.fuels.filter((f) => (f.fixedL ?? 0) > 0);

/** A trip of a plan as the key of a map. */
export const tripKey = (tankerId: string, tripNo: number) => `${tankerId}|${tripNo}`;

/** Rounds litres down to whole 100 L. */
export const floorStep = (litres: number) => Math.floor(litres / LITRE_STEP) * LITRE_STEP;

/** Eq. 21: 15 minutes plus 3 per 1,000 L delivered at the stop, rounded up to the minute. */
export function unloadingMinutes(
  litres: number,
  params: { unloadingBaseMin: number; unloadingMinPer1000L: number },
): number {
  return Math.ceil((params.unloadingBaseMin * 1000 + params.unloadingMinPer1000L * litres) / 1000);
}

/** A tanker with its compartments sorted by position. */
export interface Tanker extends RoutingTanker {
  sizes: readonly number[];
  capacityL: number;
}

export class Network {
  readonly stations: readonly RoutingStation[];
  readonly warehouses: readonly RoutingWarehouse[];
  readonly tankers: readonly Tanker[];
  readonly drivers: readonly RoutingDriver[];
  private readonly index: ReadonlyMap<string, number>;
  private readonly stationById: ReadonlyMap<string, RoutingStation>;
  private readonly wantedById: ReadonlyMap<string, readonly FuelRequest[]>;

  constructor(readonly problem: RoutingProblem) {
    this.stations = [...problem.stations].sort(
      (a, b) => a.rank - b.rank || byText(a.stationId, b.stationId),
    );
    this.warehouses = [...problem.warehouses].sort((a, b) => byText(a.warehouseId, b.warehouseId));
    this.tankers = [...problem.tankers]
      .sort((a, b) => byText(a.tankerId, b.tankerId))
      .map((t) => {
        const sizes = [...t.compartments]
          .sort((a, b) => a.position - b.position)
          .map((c) => c.sizeL);
        return { ...t, sizes, capacityL: sizes.reduce((s, x) => s + x, 0) };
      });
    this.drivers = [...problem.drivers].sort((a, b) => byText(a.driverId, b.driverId));
    this.index = new Map(problem.matrix.points.map((p, i) => [p, i]));
    this.stationById = new Map(this.stations.map((s) => [s.stationId, s]));
    this.wantedById = new Map(
      this.stations.map((s) => [s.stationId, s.fuels.filter((f) => wantedL(f) > 0)]),
    );
  }

  station(id: string): RoutingStation {
    return this.stationById.get(id)!;
  }

  /** The fuels of a station with litres to deliver, above 0. */
  wantedFuels(stationId: string): readonly FuelRequest[] {
    return this.wantedById.get(stationId)!;
  }

  hasDistances(pointId: string): boolean {
    return this.index.has(pointId);
  }

  km(from: string, to: string): number {
    return this.problem.matrix.kmHundredths[this.index.get(from)!]![this.index.get(to)!]!;
  }

  minutes(from: string, to: string): number {
    return this.problem.matrix.minutes[this.index.get(from)!]![this.index.get(to)!]!;
  }

  /** Eq. 18 order: warehouses with distances, closest first; ties go to the lower warehouse ID (FR-34). */
  warehousesByDistance(stationId: string): string[] {
    return this.warehouses
      .map((w) => w.warehouseId)
      .filter((w) => this.hasDistances(w))
      .sort((a, b) => this.km(a, stationId) - this.km(b, stationId) || byText(a, b));
  }

  stock(warehouseId: string, fuelTypeId: string): number {
    const w = this.warehouses.find((x) => x.warehouseId === warehouseId);
    return w?.stock.find((s) => s.fuelTypeId === fuelTypeId)?.stockL ?? 0;
  }
}
