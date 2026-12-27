// Read-only lookups over a problem and a result, shared by the checks of the PlanValidator.
import type {
  FuelRequest,
  PlannedRoute,
  RoutingProblem,
  RoutingResult,
  RoutingStation,
} from '../routing-types';

/** The validator's own copy of the 100 L step (TBL-21). */
export const STEP = 100;

export const text = (a: string, b: string) => a.localeCompare(b);

export const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

/** Read-only lookups over the problem and the result. */
export class View {
  readonly stations = new Map<string, RoutingStation>();
  readonly tankers;
  private readonly index: Map<string, number>;

  constructor(
    readonly problem: RoutingProblem,
    readonly result: RoutingResult,
    /** An edited plan may keep an emptied trip: no leg, no time, no litres (P7). */
    readonly edited = false,
  ) {
    for (const s of problem.stations) this.stations.set(s.stationId, s);
    this.tankers = new Map(problem.tankers.map((t) => [t.tankerId, t]));
    this.index = new Map(problem.matrix.points.map((p, i) => [p, i]));
  }

  has(point: string) {
    return this.index.has(point);
  }

  km(a: string, b: string) {
    return this.problem.matrix.kmHundredths[this.index.get(a)!]![this.index.get(b)!]!;
  }

  min(a: string, b: string) {
    return this.problem.matrix.minutes[this.index.get(a)!]![this.index.get(b)!]!;
  }

  stockOf(w: string, fuel: string) {
    const wh = this.problem.warehouses.find((x) => x.warehouseId === w);
    return wh?.stock.find((s) => s.fuelTypeId === fuel)?.stockL ?? 0;
  }

  /** Litres of a fuel loaded at a warehouse over the whole plan. */
  loaded(w: string, fuel: string) {
    return sum(
      this.result.routes
        .filter((r) => r.warehouseId === w)
        .flatMap((r) => r.stops.flatMap((s) => s.quantities))
        .filter((q) => q.fuelTypeId === fuel)
        .map((q) => q.litres),
    );
  }

  remainingAtEnd(w: string, fuel: string) {
    return this.stockOf(w, fuel) - this.loaded(w, fuel);
  }

  /** Warehouses with distances by road distance to the station, ties by warehouse ID. */
  closestFirst(stationId: string): string[] {
    return this.problem.warehouses
      .map((w) => w.warehouseId)
      .filter((w) => this.has(w))
      .sort((a, b) => this.km(a, stationId) - this.km(b, stationId) || text(a, b));
  }

  /** Where each station is delivered: route and litres per fuel. */
  deliveries(): Map<string, { route: PlannedRoute; litres: Map<string, number> }[]> {
    const out = new Map<string, { route: PlannedRoute; litres: Map<string, number> }[]>();
    for (const route of this.result.routes)
      for (const stop of route.stops) {
        const litres = new Map(stop.quantities.map((q) => [q.fuelTypeId, q.litres]));
        out.set(stop.stationId, [...(out.get(stop.stationId) ?? []), { route, litres }]);
      }
    return out;
  }
}

/** The litres to deliver: those the manager fixed (P7), or else the request. */
export const wanted = (f: FuelRequest) => f.fixedL ?? f.requestedL;

/** The fuels a station must receive. */
export const requested = (s: RoutingStation) => s.fuels.filter((f) => wanted(f) > 0);
