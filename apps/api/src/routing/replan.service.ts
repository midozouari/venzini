import { Injectable } from '@nestjs/common';
import { displayDay, type PlanView, type StopDecisionResponse } from '@venzini/contracts';
import { Clock } from '../core/clock/clock';
import { VenziniError } from '../core/errors/venzini-error';
import type { SessionUser } from '../core/security/session-user';
import type { Prisma } from '../generated/prisma/client';
import type { PlanConstraints } from './plan-inputs';
import { PlanLog } from './plan-log';
import { PlanMaker, type PlanPurpose } from './plan-maker';
import { PlanQueue } from './plan-queue';
import { PlanRepository } from './plan.repository';
import { type EditablePlan, PlanService } from './plan.service';
import type { StoredPlan } from './plan-view';
import { checkPlan, keepApprovals, lockPlan, planStatus } from './plan-write';
import { rejectStation, replanSummary } from './rejection';
import { storedRows } from './stored-result';

/** A new optimal plan asked by a change of the current one. */
export interface Replan {
  planId: string;
  expectedVersion: number;
  actor: SessionUser;
  purpose: Exclude<PlanPurpose, 'new_plan'>;
  /**
   * What the manager fixed or rejected once the change is made; throws when the change is not allowed. Called
   * before the queue, so a wrong request is refused at once, and again at its turn.
   */
  constraints(
    current: EditablePlan,
    tx: Prisma.TransactionClient,
  ): PlanConstraints | Promise<PlanConstraints>;
  /** The version of the new plan. */
  versionAfter(current: StoredPlan): number;
  /** What else is written with the new plan, in the same transaction; throwing undoes everything. */
  store(tx: Prisma.TransactionClient, before: StoredPlan, after: StoredPlan): Promise<void>;
}

/** What a rejection changed, for the answer of API-15 (Build 4). */
export type RejectionSummary = NonNullable<StopDecisionResponse['replan']>;

/**
 * The re-plans of a quantity edit (FR-59, SEQ-04) and of a rejected delivery (FR-82, SEQ-05): a new optimal plan from
 * the newest resources that keeps what the manager fixed and leaves out what they rejected. As for API-11, it
 * waits in the queue and is calculated outside any transaction; the day, the plan and its version are checked again
 * under the locks, and everything is written whole or not at all.
 */
@Injectable()
export class ReplanService {
  constructor(
    private readonly queue: PlanQueue,
    private readonly maker: PlanMaker,
    private readonly plans: PlanRepository,
    private readonly planService: PlanService,
    private readonly log: PlanLog,
    private readonly clock: Clock,
  ) {}

  /** The ID of the new current plan. */
  async replan(request: Replan): Promise<string> {
    await this.open(request);
    return this.queue.run(request.actor.id, () => this.make(request));
  }

  /**
   * FR-82, D-23: the day planned again without this delivery. The old plan keeps the rejected stop and is partly
   * decided; the new one leaves the station out for good. API-15 calls it with the log entry to write (Build 4).
   */
  async reject(
    {
      planId,
      stopId,
      expectedVersion,
    }: { planId: string; stopId: string; expectedVersion: number },
    actor: SessionUser,
    store: Replan['store'] = async () => undefined,
  ): Promise<{ view: PlanView; replan: RejectionSummary }> {
    let replan: RejectionSummary | undefined;
    const newId = await this.replan({
      planId,
      expectedVersion,
      actor,
      purpose: 'rejection',
      constraints: ({ plan, constraints }) => {
        const stop = plan.routes.flatMap((r) => r.stops).find((s) => s.stop_id === stopId);
        if (!stop) throw new VenziniError('ERR-API-01');
        if (stop.decision_status !== 'pending')
          throw new VenziniError('ERR-VAL-04', { day: displayDay(plan.delivery_day) });
        return rejectStation(constraints, plan, stop);
      },
      versionAfter: () => 1,
      store: async (tx, before, after) => {
        await this.plans.markRejected(tx, planId, stopId, this.clock.now());
        replan = replanSummary(before, after, stopId);
        await store(tx, before, after);
      },
    });
    return { view: await this.planService.byId(newId), replan: replan! };
  }

  /** The plan as it is now and the constraints of the next one, or the refusal. */
  private open(request: Replan): Promise<{ day: string; constraints: PlanConstraints }> {
    return this.plans.snapshot(async (tx) => {
      await checkPlan(tx, request.planId, request.expectedVersion);
      const current = await this.planService.editable(request.planId, tx);
      return {
        day: current.plan.delivery_day,
        constraints: await request.constraints(current, tx),
      };
    });
  }

  /** One re-plan, alone in the queue. */
  private async make(request: Replan): Promise<string> {
    const { planId, expectedVersion } = request;
    const { day, constraints } = await this.open(request);
    const made = await this.maker.make(day, constraints, request.purpose);
    const newId = await this.plans.transaction(async (tx) => {
      // The same plan and version as when the constraints were read, so they still hold.
      await lockPlan(tx, planId, expectedVersion);
      const before = (await this.plans.find(planId, tx))!;
      const rows = keepApprovals(storedRows(before), made.rows);
      const id = await this.plans.replaceCurrent(
        tx,
        {
          ...made.header,
          kind: 'optimal',
          parent_plan_id: planId,
          status: planStatus(
            'optimal',
            rows.routes.flatMap((r) => r.stops),
            constraints.rejected.length,
          ),
          version: request.versionAfter(before),
          created_by: request.actor.id,
        },
        rows,
      );
      await request.store(tx, before, (await this.plans.find(id, tx))!);
      return id;
    });
    this.log.stored({ plan_id: newId, ...made.line });
    return newId;
  }
}
