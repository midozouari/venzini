// A rejected delivery (P7; FR-82, D-23; docs/phase-7-plan.md, point d): what the next plans of the day remember of
// it, and what the re-plan changed. Pure.
import type { StopDecisionResponse } from '@venzini/contracts';
import type { PlanConstraints } from './plan-inputs';
import type { StoredPlan, StoredStop } from './plan-view';

const stopsOf = (plan: StoredPlan) => plan.routes.flatMap((r) => r.stops);

/**
 * The station is left out of every next plan, with its risk as the manager saw it and every fuel it does not get:
 * those of the stop and those the plan already left out. Its fixed litres have no more meaning.
 */
export function rejectStation(
  { fixed, rejected }: PlanConstraints,
  plan: StoredPlan,
  stop: StoredStop,
): PlanConstraints {
  const { station_id, risk_level, hours_to_stockout } = stop;
  const unserved = plan.unserved.filter((u) => u.station_id === station_id);
  const fuels = [...stop.quantities, ...unserved].map((f) => f.fuel_type_id);
  return {
    fixed: fixed.filter((f) => f.station_id !== station_id),
    rejected: [
      ...rejected,
      { station_id, risk_level, hours_to_stockout, fuel_type_ids: [...new Set(fuels)] },
    ],
  };
}

/** The `replan` of API-15: approvals by the stop IDs of the new plan; new and lost deliveries by station. */
export function replanSummary(
  before: StoredPlan,
  after: StoredPlan,
  rejectedStopId: string,
): NonNullable<StopDecisionResponse['replan']> {
  const old = new Map(stopsOf(before).map((s) => [s.station_id, s]));
  const { station_id, risk_level } = stopsOf(before).find((s) => s.stop_id === rejectedStopId)!;
  const wasApproved = stopsOf(after).filter(
    (s) => old.get(s.station_id)?.decision_status === 'approved',
  );
  const served = new Set(stopsOf(after).map((s) => s.station_id));
  const now = (status: string) =>
    wasApproved.filter((s) => s.decision_status === status).map((s) => s.stop_id);
  return {
    previous_plan_id: before.plan_id,
    not_dispatched: { station_id, risk_level },
    kept_approved: now('approved'),
    returned_to_pending: now('pending'),
    newly_served: stopsOf(after)
      .map((s) => s.station_id)
      .filter((id) => !old.has(id)),
    no_longer_served: stopsOf(before)
      .filter((s) => s.decision_status === 'approved' && !served.has(s.station_id))
      .map((s) => ({ station_id: s.station_id, risk_level: s.risk_level })),
  };
}
