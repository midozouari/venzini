// One station's turn in ALG-04 (SDD 5.9.4): allocation (ALG-03 Eq. 18 and 19), then the cheapest insertion
// (Eq. 24). Used by the construction for every station, and again by the local search for the stations left
// without a stop, with the stock left at that moment: nothing is reused from the first try.
import { allocate, type AllocationContext, byUrgency, enoughL, holdsFixed } from './allocation';
import type { Construction, StopLoad, TankerTrips, Trips } from './construction';
import { fixedFuels, LITRE_STEP, wantedL } from './network';
import { addObjective, compareObjective, type PlanObjective } from './objective';
import type { FallbackFuel, RoutingStation, UnservedFuel } from './routing-types';

/** What the plan says about one station besides its stop. */
export interface StationRows {
  unserved: readonly UnservedFuel[];
  fallbacks: readonly FallbackFuel[];
}

/** A complete plan at any moment: every station has a stop, or its unserved rows. */
export interface PlanState {
  ctx: AllocationContext;
  construction: Construction;
  objective: PlanObjective;
  rows: Map<string, StationRows>;
}

/** Tries to place a station and writes its rows; the tanker that takes it, or null. */
function place(plan: PlanState, station: RoutingStation, retry: boolean): TankerTrips | null {
  const { ctx, construction, objective, rows } = plan;
  const id = station.stationId;
  const { allocation, unserved } = allocate(ctx, station);
  if (!allocation) {
    rows.set(id, { unserved, fallbacks: [] });
    return null;
  }
  const { warehouseId, quantities, fallbacks } = allocation;
  const left = objective.ofUnserved(station);
  const placed = construction.insert(
    warehouseId,
    { stationId: id, litres: quantities.reduce((s, q) => s + q.litres, 0), quantities },
    retry
      ? (t, trips, schedules) => {
          const tanker = t.pair.tanker;
          const now = objective.ofTrips(tanker, t.trips, construction.schedules(tanker, t.trips));
          const after = objective.ofTrips(tanker, trips, schedules);
          return compareObjective(after, addObjective(now, left)) < 0;
        }
      : undefined,
  );
  if (placed.ok) {
    ctx.ledger.take(warehouseId, quantities);
    rows.set(id, { unserved, fallbacks });
    return placed.tanker;
  }
  // The stock was never taken (point b), so the next stations can use it.
  rows.set(id, {
    unserved: [
      ...unserved,
      ...quantities.map((q) => ({
        stationId: id,
        fuelTypeId: q.fuelTypeId,
        reason: q.litres === 0 ? { code: 'set_to_zero' as const } : placed.reason,
      })),
    ],
    fallbacks: [],
  });
  return null;
}

/** The construction's turn of a station: placed wherever it fits (Eq. 24). */
export function placeStation(plan: PlanState, station: RoutingStation): void {
  if (plan.ctx.net.hasDistances(station.stationId)) {
    place(plan, station, false);
    return;
  }
  plan.rows.set(station.stationId, {
    unserved: station.fuels
      .filter((f) => wantedL(f) > 0 || f.fixedL === 0)
      .map((f) => ({
        stationId: station.stationId,
        fuelTypeId: f.fuelTypeId,
        reason: { code: wantedL(f) > 0 ? 'no_distance' : 'set_to_zero' },
      })),
    fallbacks: [],
  });
}

/** A retry: placed only where the plan gets better (Eq. 23); the tanker that takes it, or null. */
export const retryStation = (plan: PlanState, station: RoutingStation): TankerTrips | null =>
  place(plan, station, true);

/** Takes a stop out of the plan and gives its stock back; false (nothing changed) when a rule would break. */
export function removeStop(plan: PlanState, t: TankerTrips, stop: StopLoad): boolean {
  const [first, second] = t.trips.map((trip) => trip.filter((s) => s !== stop));
  const trips: Trips = first!.length > 0 ? [first!, second!] : [second!, []];
  // Driving is faster on long legs, so one stop less can still make a later stop later.
  if (!plan.construction.check(t.pair.tanker, trips, [true, trips[1].length > 0]).ok) return false;
  t.trips = trips;
  plan.ctx.ledger.giveBack(t.pair.tanker.homeWarehouseId, stop.quantities);
  return true;
}

/**
 * A station's turn again inside the search of one warehouse, placed wherever it fits (Eq. 24). False, with
 * nothing changed, when Eq. 18 now sends it to another warehouse: this search may not change that one.
 */
export function reinsert(plan: PlanState, warehouseId: string, station: RoutingStation): boolean {
  const { allocation } = allocate(plan.ctx, station);
  if (allocation && allocation.warehouseId !== warehouseId) return false;
  place(plan, station, false);
  return true;
}

/** The fuels this warehouse has less than 100 L of. */
export const emptyFuels = ({ ctx }: PlanState, warehouseId: string): string[] =>
  [...new Set(ctx.net.stations.flatMap((s) => s.fuels.map((f) => f.fuelTypeId)))].filter(
    (fuel) => ctx.ledger.remaining(warehouseId, fuel) < LITRE_STEP,
  );

/**
 * Stock given back can make a decision of the plan untrue: a reduced quantity, a fallback or a no_stock reason
 * (Eq. 18 and 19, FR-38) holds only while the warehouse has less than 100 L of the fuel. True when nothing in
 * the plan needs one of the `refilled` fuels to be out of stock at this warehouse.
 */
export function stockReasonsHold(
  { ctx, construction, rows }: PlanState,
  warehouseId: string,
  refilled: readonly string[],
): boolean {
  if (refilled.length === 0) return true;
  const closer = (stationId: string, used: string) => {
    const order = ctx.net.warehousesByDistance(stationId);
    return order.indexOf(warehouseId) < order.indexOf(used);
  };
  const isFixed = (stationId: string, fuel: string) =>
    ctx.net.station(stationId).fuels.some((f) => f.fuelTypeId === fuel && f.fixedL !== undefined);
  const reduced = construction.tankers
    .filter((t) => t.pair.tanker.homeWarehouseId === warehouseId)
    .flatMap((t) => t.trips.flat())
    .some((s) =>
      s.quantities.some(
        (q) =>
          q.litres < q.requestedL &&
          refilled.includes(q.fuelTypeId) &&
          !isFixed(s.stationId, q.fuelTypeId),
      ),
    );
  const untrue = (r: StationRows) =>
    r.fallbacks.some(
      (f) => refilled.includes(f.fuelTypeId) && closer(f.stationId, f.warehouseId),
    ) ||
    r.unserved.some(
      ({ fuelTypeId, reason }) =>
        reason.code === 'no_stock' &&
        (reason.warehouseId ?? warehouseId) === warehouseId &&
        refilled.includes(fuelTypeId),
    );
  return !reduced && ![...rows.values()].some(untrue);
}

/**
 * Would Eq. 18 now load this stop at `warehouseId` instead of `loadedAt`? Only a station with fixed litres can: they
 * kept it away from a warehouse that was short of them. True when the warehouse has them all, and enough of a fuel
 * more urgent than the one that decided; of the deciding fuel itself when it is also the closer warehouse.
 */
function wouldLoadHere(
  { net, ledger }: AllocationContext,
  warehouseId: string,
  loadedAt: string,
  { stationId, quantities }: StopLoad,
): boolean {
  const station = net.station(stationId);
  if (fixedFuels(station).length === 0 || !holdsFixed(ledger, warehouseId, station)) return false;
  const order = net.warehousesByDistance(stationId);
  const isCloser = order.indexOf(warehouseId) < order.indexOf(loadedAt);
  const got = new Set(quantities.filter((q) => q.litres > 0).map((q) => q.fuelTypeId));
  const fuels = net.wantedFuels(stationId).toSorted(byUrgency);
  const deciding = fuels.findIndex((f) => got.has(f.fuelTypeId));
  return fuels
    .slice(0, isCloser ? deciding + 1 : deciding)
    .some((f) => ledger.remaining(warehouseId, f.fuelTypeId) >= enoughL(f));
}

/**
 * A move that gave stock back to this warehouse may make the choice of a station with fixed litres untrue (Eq. 18,
 * P7). True when every stop loaded elsewhere would still load there.
 */
export function fixedStillAway({ ctx, construction }: PlanState, warehouseId: string): boolean {
  return construction.tankers
    .filter((t) => t.pair.tanker.homeWarehouseId !== warehouseId)
    .every((t) =>
      t.trips
        .flat()
        .every((stop) => !wouldLoadHere(ctx, warehouseId, t.pair.tanker.homeWarehouseId, stop)),
    );
}
