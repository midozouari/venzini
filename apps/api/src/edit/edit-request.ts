// The checks of an edit against the plan (API-13; FR-55, FR-56, FR-58, FR-59, BR-18, BR-28), after the schema: from the IDs
// of the request to a move of the engine, or to litres the next plan must deliver. Pure. Same refusals, in the same order, as the mock.
import { type EditRequest, formatNumber } from '@venzini/contracts';
import { VenziniError } from '../core/errors/venzini-error';
import type { StopMove } from '../routing/engine/recalculate';
import type { RoutingProblem, TripRef } from '../routing/engine/routing-types';
import type { EditablePlan } from '../routing/plan.service';
import type { StoredPlan, StoredRoute } from '../routing/plan-view';
import { storedResult } from '../routing/stored-result';
import { quantityLimit } from './engine/quantity-limit';

export type MoveEdit = Extract<EditRequest, { kind: 'reorder' | 'move' }>;
export type QuantityEdit = Extract<EditRequest, { kind: 'quantity' }>;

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

const wrong = (field: string, name: string, rule: string) =>
  new VenziniError('ERR-VAL-02', { field: name, rule }, { field });

/** The litres the manager sets, and what the system had recommended there. */
export interface RequestedQuantity {
  station_id: string;
  fuel_type_id: string;
  litres: number;
  recommended_l: number;
}

/**
 * FR-58, FR-59: the litres to fix in the next plan, at most the maximum of the plan being edited (BR-28), which is
 * calculated here again: the one the screen showed is never trusted. Route edits are replaced only when the
 * manager confirmed it.
 */
export function requestedQuantity(
  { plan, inputs }: Pick<EditablePlan, 'plan' | 'inputs'>,
  edit: QuantityEdit,
  fuelName: (id: string) => string,
): RequestedQuantity {
  const stop = plan.routes.flatMap((r) => r.stops).find((s) => s.stop_id === edit.stop_id);
  if (!stop) throw new VenziniError('ERR-API-01');
  const { fuel_type_id, litres } = edit;
  const quantity = stop.quantities.find((q) => q.fuel_type_id === fuel_type_id);
  if (!quantity) throw wrong('fuel_type_id', 'Fuel type ID', 'is not delivered at this stop');
  if (plan.kind === 'edited' && edit.confirm_replace_route_edits !== true)
    throw new VenziniError(
      'ERR-VAL-01',
      { field: 'Confirm replace route edits' },
      { field: 'confirm_replace_route_edits' },
    );
  const { station_id } = stop;
  const limit = quantityLimit(inputs, storedResult(plan, inputs), station_id, fuel_type_id);
  if (limit.maxL === null)
    throw wrong('litres', 'Litres', 'the maximum for this stop is not known');
  if (litres > limit.maxL) {
    const max = formatNumber(limit.maxL);
    const at = { field: 'litres' };
    if (limit.binding === 'tanker')
      throw new VenziniError('ERR-VAL-05a', { tanker: limit.tanker.tankerId, max }, at);
    if (limit.binding === 'tank') throw new VenziniError('ERR-VAL-05b', { max }, at);
    const { warehouseId: warehouse } = limit.warehouse;
    throw new VenziniError('ERR-VAL-05c', { fuel: fuelName(fuel_type_id), warehouse, max }, at);
  }
  return { station_id, fuel_type_id, litres, recommended_l: quantity.recommended_l };
}
