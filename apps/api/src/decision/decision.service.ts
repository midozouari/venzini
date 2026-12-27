import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  displayDay,
  type PlanDecisionRequest,
  type PlanDecisionResponse,
  type PlanView,
  type StopDecisionRequest,
  type StopDecisionResponse,
} from '@venzini/contracts';
import { Clock } from '../core/clock/clock';
import { VenziniError } from '../core/errors/venzini-error';
import type { SessionUser } from '../core/security/session-user';
import { toDbDate } from '../data/dates';
import { ReferenceDataRepository } from '../data/reference-data.repository';
import { EditRepository } from '../edit/edit.repository';
import type { Prisma } from '../generated/prisma/client';
import { ResourceService } from '../resources/resource.service';
import { type BasedPlan, PlanService } from '../routing/plan.service';
import { PlanRepository } from '../routing/plan.repository';
import { decisionFailure, lockPlan, planStatus } from '../routing/plan-write';
import { rejectStation, replanSummary } from '../routing/rejection';
import { ReplanService } from '../routing/replan.service';
import { DecisionLogRepository, type NewLogEntry } from './decision-log.repository';
import { blockingTrip, overloadError } from './overload';
import {
  decidedAction,
  decidedPlan,
  inputVersions,
  loggedEdits,
  recommendedAction,
  recommendedPlan,
  type SnapshotNames,
} from './snapshots';

/** Who decides, and the request it came with. */
interface Decider {
  actor: SessionUser;
  correlationId: string;
}

type Decision = 'approved' | 'rejected';
type StopView = PlanView['routes'][number]['stops'][number];

/** What was decided at one moment, for its log entries. */
interface Decided extends Decider {
  decision: Decision;
  at: Date;
  stops: readonly StopView[];
  note?: string | undefined;
  /** API-16: one more entry for the whole plan. */
  wholePlan?: boolean;
}

const stopsOf = (view: PlanView) => view.routes.flatMap((r) => r.stops);
const isPending = (s: Pick<StopView, 'decision_status'>) => s.decision_status === 'pending';
const twoDigits = (n: number) => String(n).padStart(2, '0');
const clockTime = (minutes: number) =>
  `${twoDigits(Math.floor(minutes / 60))}:${twoDigits(minutes % 60)}`;

/** The pending stop the manager decides, or the refusal (SM-02). */
function pendingStop<S extends Pick<StopView, 'stop_id' | 'decision_status'>>(
  plan: { delivery_day: string; stops: readonly S[] },
  stopId: string,
): S {
  const stop = plan.stops.find((s) => s.stop_id === stopId);
  if (!stop) throw new VenziniError('ERR-API-01');
  if (!isPending(stop))
    throw new VenziniError('ERR-VAL-04', { day: displayDay(plan.delivery_day) });
  return stop;
}

/** The plan with these stops decided. */
const withDecision = (view: PlanView, ids: ReadonlySet<string>, status: Decision): PlanView => ({
  ...view,
  routes: view.routes.map((r) => ({
    ...r,
    stops: r.stops.map((s) => (ids.has(s.stop_id) ? { ...s, decision_status: status } : s)),
  })),
});

/**
 * DecisionService (MOD-DEC, SDD 5.2, SEQ-05, SEQ-06): API-15 and API-16, for a manager only (BR-01). The decision, its
 * log entries, the new plan of a rejection and the lock of the day are one transaction, under the day lock and
 * the row lock: all of them are stored or none (FR-71, ERR-SYS-04).
 */
@Injectable()
export class DecisionService {
  constructor(
    private readonly plans: PlanRepository,
    private readonly planService: PlanService,
    private readonly replans: ReplanService,
    private readonly edits: EditRepository,
    private readonly resources: ResourceService,
    private readonly reference: ReferenceDataRepository,
    private readonly decisions: DecisionLogRepository,
    private readonly clock: Clock,
  ) {}

  /** API-15. */
  decideStop(
    planId: string,
    stopId: string,
    { decision, expected_version, note }: StopDecisionRequest,
    by: Decider,
  ): Promise<StopDecisionResponse> {
    const request = { planId, stopId, expectedVersion: expected_version, note };
    return decision === 'approve' ? this.approve(request, by) : this.reject(request, by);
  }

  private async approve(
    { planId, stopId, expectedVersion, note }: StopRequest,
    by: Decider,
  ): Promise<StopDecisionResponse> {
    const { plan, ids } = await this.write(planId, expectedVersion, async (view, tx) => {
      const { delivery_day } = view.plan;
      const stop = pendingStop({ delivery_day, stops: stopsOf(view) }, stopId);
      const { tanker_id } = view.routes.find((r) => r.stops.includes(stop))!;
      await this.refuseOverload(view, tx, tanker_id);
      return { ...by, decision: 'approved', stops: [stop], note };
    });
    return {
      stop: { stop_id: stopId, decision_status: 'approved' },
      plan,
      replan: null,
      log_entry_ids: ids,
    };
  }

  /** API-16: every pending delivery; those already decided keep their status. "Reject all" makes no new plan. */
  async decidePlan(
    planId: string,
    { decision, expected_version }: PlanDecisionRequest,
    by: Decider,
  ): Promise<PlanDecisionResponse> {
    const { plan, ids } = await this.write(planId, expected_version, async (view, tx) => {
      const stops = stopsOf(view).filter(isPending);
      if (stops.length === 0)
        throw new VenziniError('ERR-VAL-04', {}, { variant: 'nothing_to_decide' });
      if (decision === 'reject_all') return { ...by, decision: 'rejected', stops, wholePlan: true };
      await this.refuseOverload(view, tx);
      return { ...by, decision: 'approved', stops, wholePlan: true };
    });
    return {
      plan,
      // One entry per delivery and one for the plan.
      decided_actions: ids.length - 1,
      resources_locked: plan.status === 'decided',
      log_entry_ids: ids,
    };
  }

  /**
   * A decision that keeps the plan. The order matters: stops, log entries, then `decided`, after which the
   * database refuses any change of the plan, then the lock of the resources (BR-30).
   */
  private async write(
    planId: string,
    expectedVersion: number,
    decide: (view: PlanView, tx: Prisma.TransactionClient) => Promise<Omit<Decided, 'at'>>,
  ): Promise<{ plan: StopDecisionResponse['plan']; ids: string[] }> {
    try {
      return await this.plans.transaction(async (tx) => {
        await lockPlan(tx, planId, expectedVersion);
        const view = await this.planService.view(planId, tx);
        const decided = { ...(await decide(view, tx)), at: this.clock.now() };
        const stopIds = decided.stops.map((s) => s.stop_id);
        await this.plans.decideStops(tx, planId, stopIds, decided.decision, decided.at);

        const based = await this.planService.based(planId, tx);
        const after = withDecision(view, new Set(stopIds), decided.decision);
        const ids = await this.log(tx, based, after, decided);

        const { kind, delivery_day } = view.plan;
        const status = planStatus(kind, stopsOf(after), based.constraints.rejected.length);
        const version = expectedVersion + 1;
        await this.plans.setStatus(tx, planId, { status, version });
        if (status === 'decided') await this.resources.closeDay(delivery_day, tx);
        return { plan: { plan_id: planId, status, version }, ids };
      });
    } catch (error) {
      throw decisionFailure(error);
    }
  }

  /**
   * FR-82, D-23: a new optimal plan without the station. The old plan keeps the rejected stop and is partly decided;
   * the station is left out of every next plan of the day. Without a possible plan nothing is rejected (422
   * ERR-PLAN-03); a failed calculation is ERR-SYS-01, a failed write ERR-SYS-04.
   */
  private async reject(
    { planId, stopId, expectedVersion, note }: StopRequest,
    by: Decider,
  ): Promise<StopDecisionResponse> {
    const pending = ({ plan }: BasedPlan) =>
      pendingStop(
        { delivery_day: plan.delivery_day, stops: plan.routes.flatMap((r) => r.stops) },
        stopId,
      );
    try {
      return await this.replans.replan({
        planId,
        expectedVersion,
        actor: by.actor,
        purpose: 'rejection',
        check: pending,
        constraints: (current) => ({
          constraints: rejectStation(current.constraints, current.plan, pending(current)),
          context: null,
        }),
        versionAfter: () => 1,
        store: async (tx, before, after) => {
          const at = this.clock.now();
          await this.plans.decideStops(tx, planId, [stopId], 'rejected', at);
          await this.plans.setStatus(tx, planId, { status: 'partly_decided' });
          const view = await this.planService.view(planId, tx);
          const stops = stopsOf(view).filter((s) => s.stop_id === stopId);
          const based = await this.planService.based(planId, tx);
          const decided = { ...by, decision: 'rejected', at, stops, note } as const;
          const ids = await this.log(tx, based, view, decided);
          if (after.status === 'decided') await this.resources.closeDay(after.delivery_day, tx);
          const { plan_id, status, version } = after;
          return {
            stop: { stop_id: stopId, decision_status: 'rejected' as const },
            plan: { plan_id, status, version },
            replan: replanSummary(before, after, stopId),
            log_entry_ids: ids,
          };
        },
        writeFailed: decisionFailure,
      });
    } catch (error) {
      if (error instanceof VenziniError) throw error;
      throw new VenziniError('ERR-SYS-01', {}, { cause: error });
    }
  }

  private async refuseOverload(
    view: PlanView,
    tx: Prisma.TransactionClient,
    tankerId?: string,
  ): Promise<void> {
    const trip = blockingTrip(view, tankerId);
    if (!trip) return;
    const names = new Map(
      (await this.reference.fuelTypes(tx)).map((f) => [f.fuel_type_id, f.name]),
    );
    throw overloadError(trip, (id) => names.get(id) ?? id);
  }

  /** Writes one entry per delivery, and one for the plan when it was decided whole (FR-72, FR-80). Their IDs. */
  private async log(
    tx: Prisma.TransactionClient,
    based: BasedPlan,
    view: PlanView,
    { actor, correlationId, decision, at, stops, note, wholePlan = false }: Decided,
  ): Promise<string[]> {
    const { plan, comparison, risks } = view;
    const { fixed } = based.constraints;
    const optimal =
      plan.kind === 'edited' ? await this.planService.view(plan.parent_plan_id!, tx) : view;
    const names = await this.names(tx, based);
    const edits = await this.edits.inForce(
      tx,
      plan.plan_id,
      fixed.map((f) => f.edit_id),
    );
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
    await this.decisions.append(tx, entries);
    return entries.map((e) => e.entry_id);
  }

  /** The names as they are now; the windows of the plan's own inputs, or today's for a plan without them. */
  private async names(tx: Prisma.TransactionClient, { inputs }: BasedPlan): Promise<SnapshotNames> {
    const fuels = new Map(
      (await this.reference.fuelTypes(tx)).map((f) => [f.fuel_type_id, f.name]),
    );
    const warehouses = new Map(
      (await this.reference.warehouses({}, tx)).map((w) => [w.warehouse_id, w.name]),
    );
    const windows = new Map(
      (await this.reference.stations({}, tx)).map((s) => [
        s.station_id,
        { open: s.window_open, close: s.window_close },
      ]),
    );
    for (const s of inputs?.stations ?? [])
      windows.set(s.stationId, {
        open: clockTime(s.windowOpenMin),
        close: clockTime(s.windowCloseMin),
      });
    return {
      fuel: (id) => fuels.get(id) ?? id,
      warehouse: (id) => warehouses.get(id) ?? id,
      window: (id) => windows.get(id)!,
    };
  }
}

interface StopRequest {
  planId: string;
  stopId: string;
  expectedVersion: number;
  note: string | undefined;
}
