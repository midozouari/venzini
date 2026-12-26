// The checks of a reorder or a move against the plan (API-13; FR-55, FR-56, BR-18), after the schema: from the IDs
// of the request to a move of the engine. Pure. Same refusals, in the same order, as the mock.
import type { RouteEditRequest } from '@venzini/contracts';
import { VenziniError } from '../core/errors/venzini-error';
import type { StopMove } from '../routing/engine/recalculate';
import type { RoutingProblem, TripRef } from '../routing/engine/routing-types';
import type { StoredPlan, StoredRoute } from '../routing/plan-view';

export type MoveEdit = Exclude<RouteEditRequest, { kind: 'reset' }>;

const outOfRange = (last: number) =>
  new VenziniError(
    'ERR-VAL-02',
    { field: 'Position', rule: `must be between 1 and ${last}` },
    { field: 'position' },
  );

/** The trip a move goes to: another one of the plan, loading at the same warehouse. */
function targetOf(
  plan: StoredPlan,
  problem: RoutingProblem,
  from: StoredRoute,
  toRouteId: string,
): StoredRoute {
  const to = plan.routes.find((r) => r.route_id === toRouteId);
  if (!to) throw new VenziniError('ERR-API-01');
  if (to === from)
    throw new VenziniError(
      'ERR-VAL-02',
      { field: 'To route ID', rule: 'must be another route' },
      { field: 'to_route_id' },
    );
  // The warehouse of the plan's own inputs, not today's.
  const homeOf = (r: StoredRoute) =>
    problem.tankers.find((t) => t.tankerId === r.tanker_id)!.homeWarehouseId;
  if (homeOf(to) !== homeOf(from))
    throw new VenziniError('WARN-EDIT-01', { warehouse: homeOf(from) });
  return to;
}

/** The move the manager asks for; null when the stop is dropped where it was (FR-55: no change). */
export function requestedMove(
  plan: StoredPlan,
  problem: RoutingProblem,
  edit: MoveEdit,
): StopMove | null {
  const from = plan.routes.find((r) => r.stops.some((s) => s.stop_id === edit.stop_id));
  const stop = from?.stops.find((s) => s.stop_id === edit.stop_id);
  if (!from || !stop) throw new VenziniError('ERR-API-01');
  const to = edit.kind === 'move' ? targetOf(plan, problem, from, edit.to_route_id) : from;
  const last = to.stops.length + (to === from ? 0 : 1);
  if (edit.position > last) throw outOfRange(last);
  if (to === from && edit.position === stop.stop_order) return null;
  return {
    stationId: stop.station_id,
    to: { tankerId: to.tanker_id, tripNo: to.trip_no as TripRef['tripNo'] },
    position: edit.position,
  };
}
