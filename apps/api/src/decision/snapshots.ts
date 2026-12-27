// What a decision log entry keeps (P7; FR-72, FR-80, TBL-24; docs/phase-7-plan.md, point g): frozen copies with the
// names of that moment, so an entry can be read alone later. Pure.
import {
  type ActionSnapshot,
  DecidedActionSnapshot,
  type DecidedPlanSnapshot,
  DecisionEdit,
  type PlanSnapshot,
  type PlanView,
} from '@venzini/contracts';
import { z } from 'zod';
import { EditSnapshot } from '../edit/edit-rows';
import { editSummary } from '../explanation/edit-reasons';
import type { PlanConstraints } from '../routing/plan-inputs';

type RouteView = PlanView['routes'][number];
type StopView = RouteView['stops'][number];
type Quantity = StopView['quantities'][number];

/** The names of the moment, by ID; the delivery window is the one the plan was calculated with. */
export interface SnapshotNames {
  fuel(id: string): string;
  warehouse(id: string): string;
  window(stationId: string): { open: string; close: string };
}

/** The litres of the system for the recommendation, those of the manager for the decision. */
type LitresOf = (q: Quantity) => number;
const RECOMMENDED: LitresOf = (q) => q.recommended_l;
const FINAL: LitresOf = (q) => q.final_l;

const visit = (s: StopView, names: SnapshotNames, litresOf: LitresOf) => ({
  stop_id: s.stop_id,
  station_id: s.station_id,
  station_name: s.station_name,
  stop_order: s.stop_order,
  est_arrival: s.est_arrival,
  quantities: s.quantities.map((q) => ({
    fuel_type_id: q.fuel_type_id,
    fuel_name: names.fuel(q.fuel_type_id),
    litres: litresOf(q),
  })),
});

const truck = (r: RouteView, names: SnapshotNames) => ({
  tanker_id: r.tanker_id,
  tanker_capacity_l: r.load.capacity_l,
  trip_no: r.trip_no,
  driver_id: r.driver.driver_id,
  driver_name: r.driver.full_name,
  warehouse_id: r.home_warehouse_id,
  warehouse_name: names.warehouse(r.home_warehouse_id),
});

function action(
  view: PlanView,
  stationId: string,
  names: SnapshotNames,
  litresOf: LitresOf,
): ActionSnapshot {
  const route = view.routes.find((r) => r.stops.some((s) => s.station_id === stationId));
  const stop = route?.stops.find((s) => s.station_id === stationId);
  if (!route || !stop) throw new Error(`${stationId} is not in plan ${view.plan.plan_id}`);
  const { open, close } = names.window(stationId);
  return {
    plan_id: view.plan.plan_id,
    ...visit(stop, names, litresOf),
    ...truck(route, names),
    window_open: open,
    window_close: close,
    risk_level: stop.risk_level,
    hours_to_stockout: stop.hours_to_stockout,
    reason: stop.reason,
  };
}

/** `original_recommendation` of one delivery: the station in the optimal plan, with the system's litres. */
export const recommendedAction = (optimal: PlanView, stationId: string, names: SnapshotNames) =>
  action(optimal, stationId, names, RECOMMENDED);

/** `final_version` of one delivery: the stop as it was decided. */
export const decidedAction = (
  view: PlanView,
  stationId: string,
  names: SnapshotNames,
  manager_name: string,
): z.infer<typeof DecidedActionSnapshot> => ({
  ...action(view, stationId, names, FINAL),
  manager_name,
});

const sum = (litres: readonly number[]) => litres.reduce((a, b) => a + b, 0);
const litresIn = (stops: readonly StopView[], litresOf: LitresOf) =>
  sum(stops.flatMap((s) => s.quantities.map(litresOf)));

/** The litres are added up from the snapshot's own quantities, so an entry always adds up. */
function wholePlan(view: PlanView, names: SnapshotNames, litresOf: LitresOf): PlanSnapshot {
  const { plan, routes } = view;
  return {
    plan_id: plan.plan_id,
    routes: routes.length,
    stops: routes.flatMap((r) => r.stops).length,
    total_km: plan.totals.km,
    total_minutes: plan.totals.minutes,
    total_litres: litresIn(
      routes.flatMap((r) => r.stops),
      litresOf,
    ),
    total_cost_usd: plan.totals.cost_usd,
    trips: routes.map((r) => ({
      ...truck(r, names),
      est_departure: r.est_departure,
      est_return: r.est_return,
      km: r.totals.km,
      minutes: r.totals.minutes,
      litres: litresIn(r.stops, litresOf),
      cost_usd: r.totals.cost_usd,
      stops: r.stops.map((s) => visit(s, names, litresOf)),
    })),
  };
}

/** `original_recommendation` of the whole plan. */
export const recommendedPlan = (optimal: PlanView, names: SnapshotNames): PlanSnapshot =>
  wholePlan(optimal, names, RECOMMENDED);

/** `final_version` of the whole plan: every stop is decided by now. */
export function decidedPlan(
  view: PlanView,
  names: SnapshotNames,
  manager_name: string,
): DecidedPlanSnapshot {
  const status = new Map(
    view.routes.flatMap((r) => r.stops.map((s) => [s.stop_id, s.decision_status] as const)),
  );
  const snapshot = wholePlan(view, names, FINAL);
  return {
    ...snapshot,
    manager_name,
    trips: snapshot.trips.map((t) => ({
      ...t,
      stops: t.stops.map((s) => {
        const decision_status = status.get(s.stop_id)!;
        if (decision_status === 'pending') throw new Error(`${s.stop_id} is not decided`);
        return { ...s, decision_status };
      }),
    })),
  };
}

/** An edit in the log: its sentence, and the changed stops before and after it. */
export const LoggedEdit = z.strictObject({
  ...DecisionEdit.shape,
  before: EditSnapshot,
  after: EditSnapshot,
});
export type LoggedEdit = z.infer<typeof LoggedEdit>;

/** A row of plan_edit (TBL-23), its two sides parsed. */
export type StoredEdit = Omit<LoggedEdit, 'summary'>;

/** The reorder and move edits of the plan and the quantity edits still in force, each in one sentence (FR-80). */
export function loggedEdits(
  edits: readonly StoredEdit[],
  fixed: PlanConstraints['fixed'],
  fuel: SnapshotNames['fuel'],
): LoggedEdit[] {
  const litres = new Map(fixed.map((f) => [f.edit_id, f]));
  return edits.map((edit) => ({
    ...edit,
    summary: summaryOf(edit, litres.get(edit.edit_id), fuel),
  }));
}

function summaryOf(
  { edit_id, kind, after }: StoredEdit,
  set: PlanConstraints['fixed'][number] | undefined,
  fuel: SnapshotNames['fuel'],
): string {
  if (set)
    return editSummary({
      kind: 'quantity',
      stationId: set.station_id,
      fuel: fuel(set.fuel_type_id),
      litres: set.litres,
    });
  const moved = after.stops.find((s) => s.station_id === after.station_id);
  if (!moved || (kind !== 'reorder' && kind !== 'move'))
    throw new Error(`Edit ${edit_id} (${kind}) has no sentence`);
  return editSummary({
    kind,
    stationId: moved.station_id,
    tankerId: moved.tanker_id,
    position: moved.stop_order,
  });
}

/** What the plan was made from (AI-18): resources, data and the version of each model. */
export const inputVersions = (
  resourceVersionId: string,
  basis: { data_version: string; model_versions: Record<string, string> },
): Record<string, string> => ({
  resource_version: resourceVersionId,
  data_version: basis.data_version,
  ...basis.model_versions,
});
