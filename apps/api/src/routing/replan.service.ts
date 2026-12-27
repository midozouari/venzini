import { Injectable } from '@nestjs/common';
import type { SessionUser } from '../core/security/session-user';
import type { Prisma } from '../generated/prisma/client';
import type { PlanConstraints } from './plan-inputs';
import { PlanLog } from './plan-log';
import { PlanMaker, type PlanPurpose } from './plan-maker';
import { PlanQueue } from './plan-queue';
import { PlanRepository } from './plan.repository';
import { type BasedPlan, PlanService } from './plan.service';
import type { StoredPlan } from './plan-view';
import { checkPlan, keepApprovals, lockPlan, planStatus } from './plan-write';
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
    current: BasedPlan,
    tx: Prisma.TransactionClient,
  ): PlanConstraints | Promise<PlanConstraints>;
  /** The version of the new plan. */
  versionAfter(current: StoredPlan): number;
  /** What else is written with the new plan, in the same transaction; throwing undoes everything. */
  store(tx: Prisma.TransactionClient, before: StoredPlan, after: StoredPlan): Promise<void>;
  /** The error to throw when that transaction fails; the calculation before it is not concerned. */
  writeFailed?(error: unknown): unknown;
}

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
  ) {}

  /** The ID of the new current plan. */
  async replan(request: Replan): Promise<string> {
    await this.open(request);
    return this.queue.run(request.actor.id, () => this.make(request));
  }

  /** The plan as it is now and the constraints of the next one, or the refusal. */
  private open(request: Replan): Promise<{ day: string; constraints: PlanConstraints }> {
    return this.plans.snapshot(async (tx) => {
      await checkPlan(tx, request.planId, request.expectedVersion);
      const current = await this.planService.based(request.planId, tx);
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
    const write = this.plans.transaction(async (tx) => {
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
    const newId = await write.catch((error: unknown) => {
      throw request.writeFailed?.(error) ?? error;
    });
    this.log.stored({ plan_id: newId, ...made.line });
    return newId;
  }
}
