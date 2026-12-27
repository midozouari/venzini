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

type Tx = Prisma.TransactionClient;

/**
 * A new optimal plan asked by a change of the current one. `Context` is what the change needs again when it is
 * stored, `Result` what the caller gets back.
 */
export interface Replan<Context, Result> {
  planId: string;
  expectedVersion: number;
  actor: SessionUser;
  purpose: Exclude<PlanPurpose, 'new_plan'>;
  /** Before the queue: throws when the change is not allowed, so a wrong request is refused at once. */
  check(current: BasedPlan, tx: Tx): unknown;
  /**
   * Once, at its turn: what the manager fixed or rejected once the change is made. Throws when the plan as it is now
   * does not allow it any more.
   */
  constraints(current: BasedPlan, tx: Tx): MaybePromise<Constrained<Context>>;
  /** The version of the new plan. */
  versionAfter(current: StoredPlan): number;
  /** What else is written with the new plan, in the same transaction; throwing undoes everything. */
  store(tx: Tx, before: StoredPlan, after: StoredPlan, context: Context): Promise<Result>;
  /** The error to throw when that transaction fails; the calculation before it is not concerned. */
  writeFailed?(error: unknown): unknown;
}

interface Constrained<Context> {
  constraints: PlanConstraints;
  context: Context;
}

type MaybePromise<T> = T | Promise<T>;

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

  /** What `store` returned, once the new plan is the current one. */
  async replan<Context, Result>(request: Replan<Context, Result>): Promise<Result> {
    await this.read(request, (current, tx) => request.check(current, tx));
    return this.queue.run(request.actor.id, () => this.make(request));
  }

  /** Reads the plan as it is now, or refuses it (checkPlan). */
  private read<T>(
    { planId, expectedVersion }: Pick<Replan<unknown, unknown>, 'planId' | 'expectedVersion'>,
    use: (current: BasedPlan, tx: Tx) => MaybePromise<T>,
  ): Promise<T> {
    return this.plans.snapshot(async (tx) => {
      await checkPlan(tx, planId, expectedVersion);
      return use(await this.planService.based(planId, tx), tx);
    });
  }

  /** One re-plan, alone in the queue. */
  private async make<Context, Result>(request: Replan<Context, Result>): Promise<Result> {
    const { planId, expectedVersion } = request;
    const { day, constraints, context } = await this.read(request, async (current, tx) => ({
      day: current.plan.delivery_day,
      ...(await request.constraints(current, tx)),
    }));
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
      const after = (await this.plans.find(id, tx))!;
      return { id, result: await request.store(tx, before, after, context) };
    });
    const { id, result } = await write.catch((error: unknown) => {
      throw request.writeFailed?.(error) ?? error;
    });
    this.log.stored({ plan_id: id, ...made.line });
    return result;
  }
}
