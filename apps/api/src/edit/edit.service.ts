import { Inject, Injectable } from '@nestjs/common';
import type { EditRequest, Limits, PlanView } from '@venzini/contracts';
import { Clock } from '../core/clock/clock';
import { VenziniError } from '../core/errors/venzini-error';
import type { SessionUser } from '../core/security/session-user';
import { COST_CALCULATOR } from '../cost/cost.tokens';
import type { CostCalculator } from '../cost/engine/cost-calculator';
import { ReferenceDataRepository } from '../data/reference-data.repository';
import type { Prisma } from '../generated/prisma/client';
import { moveStop, type StopMove } from '../routing/engine/recalculate';
import type { RoutingProblem, RoutingResult } from '../routing/engine/routing-types';
import type { PlanValidator } from '../routing/engine/validator/violation';
import { PlanLog } from '../routing/plan-log';
import { editedRows } from '../routing/plan-rows';
import {
  type BasedPlan,
  editablePlan,
  type EditablePlan,
  PlanService,
} from '../routing/plan.service';
import { ReplanService } from '../routing/replan.service';
import { PlanRepository } from '../routing/plan.repository';
import type { StoredPlan } from '../routing/plan-view';
import { keepApprovals, lockPlan, planStatus } from '../routing/plan-write';
import { PLAN_VALIDATOR } from '../routing/routing.tokens';
import { storedResult, storedRows } from '../routing/stored-result';
import { editSnapshots, limitsView, riskRows } from './edit-rows';
import { type MoveEdit, type QuantityEdit, requestedMove, requestedQuantity } from './edit-request';
import { EditRepository } from './edit.repository';
import { analyseEdit, type EditRisk } from './engine/edit-analyzer';
import { quantityLimit } from './engine/quantity-limit';

/**
 * EditService (MOD-EDIT, SDD 5.2, SEQ-03, SEQ-04): API-13 and API-14. A reorder, a move or a reset is one short
 * transaction under the day lock: it is calculated, checked and stored whole, or not at all (FR-57, NFR-26). A
 * quantity edit makes a new optimal plan (ReplanService).
 */
@Injectable()
export class EditService {
  constructor(
    private readonly plans: PlanRepository,
    private readonly planService: PlanService,
    private readonly replans: ReplanService,
    private readonly edits: EditRepository,
    private readonly reference: ReferenceDataRepository,
    @Inject(COST_CALCULATOR) private readonly cost: CostCalculator,
    @Inject(PLAN_VALIDATOR) private readonly validator: PlanValidator,
    private readonly log: PlanLog,
    private readonly clock: Clock,
  ) {}

  /** API-13. An unexpected failure is ERR-SYS-01 with the text of an edit: nothing was stored. */
  async edit(planId: string, edit: EditRequest, actor: SessionUser): Promise<PlanView> {
    try {
      if (edit.kind === 'quantity') return await this.quantity(planId, edit, actor);
      return await this.plans.transaction(async (tx) => {
        await lockPlan(tx, planId, edit.expected_version);
        const editable = await this.planService.editable(planId, tx);
        const changedId =
          edit.kind === 'reset'
            ? await this.reset(editable, actor, tx)
            : await this.move(editable, edit, actor, tx);
        return this.planService.view(changedId, tx);
      });
    } catch (error) {
      if (error instanceof VenziniError) throw error;
      throw new VenziniError('ERR-SYS-01', {}, { cause: error });
    }
  }

  /** API-14: the most litres of a fuel at a stop of any stored plan, on the plan as it is (FR-75). */
  limits(planId: string, stopId: string, fuelTypeId: string): Promise<Limits> {
    return this.plans.snapshot(async (tx) => {
      const { plan, inputs } = await this.planService.editable(planId, tx);
      const stop = plan.routes.flatMap((r) => r.stops).find((s) => s.stop_id === stopId);
      if (!stop?.quantities.some((q) => q.fuel_type_id === fuelTypeId))
        throw new VenziniError('ERR-API-01');
      const { station_id } = stop;
      const limit = quantityLimit(inputs, storedResult(plan, inputs), station_id, fuelTypeId);
      return limitsView(limit, station_id, (await this.fuelNames(tx))(fuelTypeId));
    });
  }

  /**
   * FR-58, FR-59: a new optimal plan with these litres and every other one the manager set, or 422 ERR-PLAN-03. 0
   * for every fuel takes the station off the plan. It never closes the day: that is a decision (FR-71).
   */
  private async quantity(
    planId: string,
    edit: QuantityEdit,
    actor: SessionUser,
  ): Promise<PlanView> {
    const requested = async (current: BasedPlan, tx: Prisma.TransactionClient) =>
      requestedQuantity(editablePlan(current), edit, await this.fuelNames(tx));
    const newId = await this.replans.replan({
      planId,
      expectedVersion: edit.expected_version,
      actor,
      purpose: 'quantity',
      check: requested,
      constraints: async (current, tx) => {
        const set = { ...(await requested(current, tx)), edit_id: await this.edits.nextId(tx) };
        const { fixed, rejected } = current.constraints;
        const others = fixed.filter(
          (f) => f.station_id !== set.station_id || f.fuel_type_id !== set.fuel_type_id,
        );
        return { constraints: { fixed: [...others, set], rejected }, context: set };
      },
      versionAfter: (current) => current.version + 1,
      store: async (tx, before, after, { edit_id, station_id }) => {
        if (after.status === 'decided')
          throw new VenziniError(
            'ERR-VAL-02',
            {
              field: 'Litres',
              rule: 'nothing would be left to decide; reject the delivery instead',
            },
            { field: 'litres' },
          );
        await this.edits.append(tx, {
          edit_id,
          plan_id: after.plan_id,
          user_id: actor.id,
          kind: 'quantity',
          created_at: this.clock.now(),
          ...editSnapshots(before, after, station_id),
        });
        return after.plan_id;
      },
    });
    return this.planService.byId(newId);
  }

  /** FR-55, FR-56: the ID of the edited plan, or of the same plan when nothing moves. */
  private async move(
    { plan, inputs, ...basis }: EditablePlan,
    edit: MoveEdit,
    actor: SessionUser,
    tx: Prisma.TransactionClient,
  ): Promise<string> {
    const move = requestedMove(plan, inputs, edit);
    if (!move) return plan.plan_id;
    const current = storedResult(plan, inputs);
    const optimal =
      plan.kind === 'optimal'
        ? current
        : storedResult((await this.plans.find(plan.parent_plan_id!, tx))!, inputs);
    const { edited, risks } = this.recalculated(plan, edit.kind, inputs, current, optimal, move);

    const currentRows = storedRows(plan);
    const rows = keepApprovals(currentRows, editedRows(plan.delivery_day, currentRows, edited));
    const header = {
      status: planStatus(
        'edited',
        rows.routes.flatMap((r) => r.stops),
        basis.constraints.rejected.length,
      ),
      version: plan.version + 1,
    };
    const now = this.clock.now();
    let planId = plan.plan_id;
    if (plan.kind === 'edited') await this.plans.update(tx, plan, rows, header);
    // SEQ-03: the first edit copies the plan, so the optimal one stays as it was.
    else
      planId = await this.plans.replaceCurrent(
        tx,
        {
          ...basis,
          ...header,
          kind: 'edited',
          parent_plan_id: plan.plan_id,
          delivery_day: plan.delivery_day,
          resource_version_id: plan.resource_version_id,
          created_by: actor.id,
          created_at: now,
          inputs,
        },
        rows,
      );

    const stored = (await this.plans.find(planId, tx))!;
    await this.edits.replaceRisks(tx, planId, riskRows(stored, risks, await this.fuelNames(tx)));
    await this.edits.append(tx, {
      plan_id: planId,
      user_id: actor.id,
      kind: edit.kind,
      created_at: now,
      ...editSnapshots(plan, stored, move.stationId),
    });
    return planId;
  }

  /** The edited plan and its risks, checked by the PlanValidator, which shares no code with either. */
  private recalculated(
    plan: StoredPlan,
    kind: MoveEdit['kind'],
    inputs: RoutingProblem,
    current: RoutingResult,
    optimal: RoutingResult,
    move: StopMove,
  ): { edited: RoutingResult; risks: EditRisk[] } {
    const outcome = moveStop(inputs, this.cost, current, move);
    if (outcome.kind === 'late_second_trip')
      throw new VenziniError(
        'ERR-PLAN-03',
        { tanker: outcome.tankerId },
        { variant: 'second_trip' },
      );
    const edited = outcome.result;
    const risks = analyseEdit(inputs, optimal, edited);
    const violations = this.validator.checkEdited(inputs, optimal, edited, risks);
    if (violations.length > 0) {
      this.log.editWithheld({ plan_id: plan.plan_id, kind }, violations);
      throw new VenziniError('ERR-SYS-01');
    }
    return { edited, risks };
  }

  /**
   * FR-60: the optimal plan the edited one was copied from is the current plan again, with a higher version.
   * Its approvals are those of the edited plan that did not change, never its own older ones. The edited plan
   * keeps the reset as its last edit. A plan without route edits has nothing to reset: no change.
   */
  private async reset(
    { plan, constraints }: EditablePlan,
    actor: SessionUser,
    tx: Prisma.TransactionClient,
  ): Promise<string> {
    if (plan.kind === 'optimal') return plan.plan_id;
    const optimal = (await this.plans.find(plan.parent_plan_id!, tx))!;
    const rows = keepApprovals(storedRows(plan), storedRows(optimal));
    const stops = rows.routes.flatMap((r) => r.stops);
    await this.plans.retireCurrent(plan.delivery_day, tx);
    await this.plans.update(tx, optimal, rows, {
      status: planStatus('optimal', stops, constraints.rejected.length),
      version: plan.version + 1,
    });
    await this.edits.append(tx, {
      plan_id: plan.plan_id,
      user_id: actor.id,
      kind: 'reset',
      created_at: this.clock.now(),
      ...editSnapshots(plan, optimal, null),
    });
    return optimal.plan_id;
  }

  private async fuelNames(tx: Prisma.TransactionClient): Promise<(id: string) => string> {
    const names = new Map(
      (await this.reference.fuelTypes(tx)).map((f) => [f.fuel_type_id, f.name]),
    );
    return (id) => names.get(id) ?? id;
  }
}
