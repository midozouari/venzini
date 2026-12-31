// The entries a decision adds to the log (FR-72, FR-80, TBL-24), from the plan as it was decided.
import { randomUUID } from 'node:crypto';
import type { PlanView } from '@venzini/contracts';
import type { SessionUser } from '../core/security/session-user';
import { toDbDate } from '../data/dates';
import type { BasedPlan } from '../routing/plan.service';
import type { NewLogEntry } from './decision-log.repository';
import {
  decidedAction,
  decidedPlan,
  inputVersions,
  loggedEdits,
  recommendedAction,
  recommendedPlan,
  type SnapshotNames,
  type StoredEdit,
} from './snapshots';

/** Who decides, and the request it came with. */
export interface Decider {
  actor: SessionUser;
  correlationId: string;
}

/** What was decided at one moment, for its log entries. */
export interface Decided extends Decider {
  decision: 'approved' | 'rejected';
  at: Date;
  stops: readonly PlanView['routes'][number]['stops'][number][];
  note?: string | undefined;
  /** API-16: one more entry for the whole plan. */
  wholePlan?: boolean;
}

/** The plan that was decided. */
interface Subject {
  based: BasedPlan;
  view: PlanView;
  /** The recommendation: the optimal plan an edited one was copied from, or the plan itself. */
  optimal: PlanView;
  /** The edits in force (FR-72). */
  edits: readonly StoredEdit[];
  names: SnapshotNames;
}

/** One entry per delivery, and one for the plan when it was decided whole. */
export function logEntries(
  { based, view, optimal, edits, names }: Subject,
  { actor, correlationId, decision, at, stops, note, wholePlan = false }: Decided,
): NewLogEntry[] {
  const { plan, comparison, risks } = view;
  const { fixed } = based.constraints;
  const noDifference = plan.totals.cost_usd === null ? null : 0;
  const common = {
    decided_at: at,
    user_id: actor.id,
    plan_id: plan.plan_id,
    delivery_day: toDbDate(plan.delivery_day),
    decision,
    // AI-07: litres the manager set are a change too, although the plan is optimal with them.
    was_edited: plan.kind === 'edited' || fixed.length > 0,
    edits: loggedEdits(edits, fixed, names.fuel),
    risks_shown: risks.map(({ type, severity, reason }) => ({ type, severity, reason })),
    cost_optimal: comparison ? comparison.cost_optimal : plan.totals.cost_usd,
    cost_final: plan.totals.cost_usd,
    cost_diff_pct:
      decision === 'rejected' ? null : comparison ? comparison.cost_diff_pct : noDifference,
    input_versions: inputVersions(plan.resource_version_id, based),
    correlation_id: correlationId,
  };
  const entries: NewLogEntry[] = stops.map(({ stop_id, station_id }) => ({
    ...common,
    entry_id: randomUUID(),
    scope: 'action',
    stop_id,
    station_id,
    note: note || null,
    original_recommendation: recommendedAction(optimal, station_id, names),
    final_version: decidedAction(view, station_id, names, actor.fullName),
  }));
  if (wholePlan)
    entries.push({
      ...common,
      entry_id: randomUUID(),
      scope: 'plan',
      note: null,
      original_recommendation: recommendedPlan(optimal, names),
      final_version: decidedPlan(view, names, actor.fullName),
    });
  return entries;
}
