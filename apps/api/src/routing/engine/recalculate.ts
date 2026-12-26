// A reorder or a move (ALG-06, SDD 5.9.6; FR-55, FR-56, FR-57): the trips of the touched tankers calculated again,
// every other trip kept as it is. Nothing is optimised (BR-12) and nothing is judged here: an overload or a
// missed window stays in the result, and the edit analyzer names it.
//
// The time rule is the one of a new plan (Eq. 20 to 22 and the later departure of point d), so an edit followed
// by its opposite gives the first numbers again. A first trip that changes moves the tanker's second trip,
// which leaves after the reload. An emptied trip stays in the plan with 0 km, 0 minutes and 0 L, so a station
// can be moved back to it; an empty first trip does not delay the second.
//
// Pure (SDD Appendix B, ADR-02), like the rest of this folder.
import type { CostCalculator } from '../../cost/engine/cost-calculator';
import type { StopLoad } from './construction';
import { DEPOT_CLOSE_MIN, DEPOT_OPEN_MIN, Network, RELOAD_MIN } from './network';
import { routeOf, summedUp } from './plan-result';
import type { PlannedRoute, RoutingProblem, RoutingResult, TripRef } from './routing-types';
import { TimeEstimator } from './time-estimator';

/** A stop put at `position` (1 = first; past the end = last) of a trip of the plan, its own trip included. */
export interface StopMove {
  stationId: string;
  to: TripRef;
  position: number;
}

export type Recalculated =
  | { kind: 'plan'; result: RoutingResult }
  /** The second trip would end after 22:00: no risk type exists for it, so the edit is refused (Q2). */
  | { kind: 'late_second_trip'; tankerId: string; returnMin: number };

const sameTrip = (a: TripRef, b: TripRef) => a.tankerId === b.tankerId && a.tripNo === b.tripNo;

const loadsOf = (r: PlannedRoute): StopLoad[] =>
  r.stops.map(({ stationId, quantities }) => ({
    stationId,
    quantities,
    litres: quantities.reduce((sum, q) => sum + q.litres, 0),
  }));

/** The trips of one tanker, first then second, with their new stops. */
function tankerRoutes(
  net: Network,
  cost: CostCalculator,
  trips: readonly { route: PlannedRoute; stops: readonly StopLoad[] }[],
): PlannedRoute[] {
  const times = new TimeEstimator(net, net.problem.params);
  let earliest = DEPOT_OPEN_MIN;
  return trips.map(({ route, stops }) => {
    const tanker = net.tankers.find((t) => t.tankerId === route.tankerId)!;
    const schedule = times.forward(route.warehouseId, stops, earliest);
    if (stops.length > 0) earliest = schedule.returnMin + RELOAD_MIN;
    return routeOf(
      net,
      cost,
      { tanker, driverId: route.driverId },
      route.tripNo,
      stops,
      times.shifted(route.warehouseId, stops, schedule),
    );
  });
}

/**
 * The plan after a move. The caller has checked the request: the station has a stop, the trip exists and
 * loads at the same warehouse (BR-18, WARN-EDIT-01).
 */
export function moveStop(
  problem: RoutingProblem,
  cost: CostCalculator,
  plan: RoutingResult,
  { stationId, to, position }: StopMove,
): Recalculated {
  const from = plan.routes.find((r) => r.stops.some((s) => s.stationId === stationId));
  const target = plan.routes.find((r) => sameTrip(r, to));
  if (!from || !target) throw new Error(`No stop of ${stationId}, or no such trip`);
  const net = new Network(problem);
  const moved = loadsOf(from).find((s) => s.stationId === stationId)!;
  const stopsNow = (route: PlannedRoute) => {
    const stops = loadsOf(route).filter((s) => s.stationId !== stationId);
    if (route === target) stops.splice(position - 1, 0, moved);
    return stops;
  };
  const touched = new Set([from.tankerId, target.tankerId]);
  const again = [...touched].flatMap((tankerId) =>
    tankerRoutes(
      net,
      cost,
      plan.routes
        .filter((r) => r.tankerId === tankerId)
        .map((route) => ({ route, stops: stopsNow(route) })),
    ),
  );
  const late = again.find(
    (r) => r.tripNo === 2 && r.stops.length > 0 && r.returnMin > DEPOT_CLOSE_MIN,
  );
  if (late) return { kind: 'late_second_trip', tankerId: late.tankerId, returnMin: late.returnMin };
  const routes = plan.routes.map((r) => again.find((a) => sameTrip(a, r)) ?? r);
  return { kind: 'plan', result: { ...plan, ...summedUp(net, cost, routes) } };
}
