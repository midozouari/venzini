import { Inject, Injectable } from '@nestjs/common';
import { displayDay, type PlanView } from '@venzini/contracts';
import { VenziniError } from '../core/errors/venzini-error';
import { isDayLocked, lockDay } from '../core/prisma/day-lock';
import type { SessionUser } from '../core/security/session-user';
import { COST_CALCULATOR } from '../cost/cost.tokens';
import type { CostCalculator } from '../cost/engine/cost-calculator';
import { ReferenceDataRepository } from '../data/reference-data.repository';
import type { Prisma } from '../generated/prisma/client';
import { ResourceService } from '../resources/resource.service';
import type { RoutingProblem } from './engine/routing-types';
import type { PlanConstraints } from './plan-inputs';
import { PlanLog } from './plan-log';
import { PlanMaker } from './plan-maker';
import { PlanQueue } from './plan-queue';
import { type PlanBasis, type PlanHeader, PlanRepository } from './plan.repository';
import type { NewPlan } from './plan-rows';
import { type StoredPlan, toPlanView } from './plan-view';
import type { CurrentPlan } from './planning-problem';

/** A new optimal plan: no parent, nothing decided. */
const NEW_PLAN = {
  kind: 'optimal',
  parent_plan_id: null,
  status: 'draft',
  version: 1,
} as const satisfies Partial<PlanHeader>;

const NO_CONSTRAINTS: PlanConstraints = { fixed: [], rejected: [] };

/** SM-01, BR-30: no new plan once a delivery of the day is decided; no approval is ever lost. */
function refuseDecided(day: string, current: CurrentPlan | null, locked: boolean): void {
  const params = { day: displayDay(day) };
  if (locked || current?.status === 'decided') throw new VenziniError('ERR-VAL-04', params);
  if (current?.status === 'partly_decided')
    throw new VenziniError('ERR-VAL-04', params, { variant: 'partly_decided' });
}

const samePlan = (a: CurrentPlan | null, b: CurrentPlan | null) =>
  a?.plan_id === b?.plan_id && a?.version === b?.version;

/** A stored plan with its constraints and versions; without inputs when it is older than them. */
export interface BasedPlan extends PlanBasis {
  plan: StoredPlan;
}

/** A stored plan and what it was calculated from. */
export interface EditablePlan extends BasedPlan {
  inputs: RoutingProblem;
}

/** A plan made before its inputs were kept cannot be edited (422, Q5); it can still be decided. */
export function editablePlan(plan: BasedPlan): EditablePlan {
  const { inputs } = plan;
  if (!inputs) throw new VenziniError('ERR-PLAN-03', {}, { variant: 'no_inputs' });
  return { ...plan, inputs };
}

/**
 * PlanService (MOD-ROUTE, SDD 5.2, SEQ-02): API-11 generate, API-12 and API-P2 read. A generation reads one
 * snapshot, calculates outside any transaction, and takes the day lock only to write, where the day and
 * the current plan are checked again (docs/phase-6-api-plan.md, section 3).
 */
@Injectable()
export class PlanService {
  constructor(
    private readonly queue: PlanQueue,
    private readonly maker: PlanMaker,
    private readonly plans: PlanRepository,
    private readonly reference: ReferenceDataRepository,
    @Inject(COST_CALCULATOR) private readonly cost: CostCalculator,
    private readonly resources: ResourceService,
    private readonly log: PlanLog,
  ) {}

  /** API-11: refused at once for a wrong or decided day; otherwise waits for its turn. */
  async generate(day: string, actor: SessionUser): Promise<PlanView> {
    await this.maker.checkRange(day);
    refuseDecided(day, await this.plans.current(day), false);
    return this.queue.run(actor.id, () => this.make(day, actor));
  }

  /** API-12: any stored plan by ID, or 404 ERR-API-01. */
  byId(planId: string): Promise<PlanView> {
    return this.plans.snapshot((tx) => this.view(planId, tx));
  }

  /** API-P2: the current plan of the day, or 404 ERR-API-01 (the planner offers "Generate plan"). */
  ofDay(day: string): Promise<PlanView> {
    return this.plans.snapshot(async (tx) => {
      const current = await this.plans.current(day, tx);
      if (!current) throw new VenziniError('ERR-API-01');
      return this.view(current.plan_id, tx);
    });
  }

  /** The plan with its constraints and versions, or 404 ERR-API-01. */
  async based(planId: string, tx: Prisma.TransactionClient): Promise<BasedPlan> {
    const basis = await this.plans.basis(planId, tx);
    if (!basis) throw new VenziniError('ERR-API-01');
    return { ...basis, plan: (await this.plans.find(planId, tx))! };
  }

  /** The plan with its inputs, for an edit or a limit. */
  async editable(planId: string, tx: Prisma.TransactionClient): Promise<EditablePlan> {
    return editablePlan(await this.based(planId, tx));
  }

  /** One generation, alone in the queue. The manager's constraints are not kept: a fresh start (Q4). */
  private async make(day: string, actor: SessionUser): Promise<PlanView> {
    let read: CurrentPlan | null = null;
    const made = await this.maker.make(day, NO_CONSTRAINTS, 'new_plan', (current, locked) => {
      refuseDecided(day, current, locked);
      read = current;
    });
    const planId = await this.write(
      { ...made.header, ...NEW_PLAN, created_by: actor.id },
      made.rows,
      read,
    );
    this.log.stored({ plan_id: planId, ...made.line });
    return this.byId(planId);
  }

  /**
   * The write transaction (SDD 5.10.3): the day lock first, then what may have changed during the
   * calculation: the day decided or partly decided (409 ERR-VAL-04), or another current plan or version
   * of it (409 ERR-API-03, so an edit is never lost, NFR-26). Newer resources do not refuse the plan: it
   * keeps its version and shows resources_changed.
   */
  private write(header: PlanHeader, plan: NewPlan, read: CurrentPlan | null): Promise<string> {
    const day = header.delivery_day;
    return this.plans.transaction(async (tx) => {
      await lockDay(tx, day);
      const current = await this.plans.current(day, tx);
      refuseDecided(day, current, await isDayLocked(tx, day));
      if (!samePlan(current, read)) throw new VenziniError('ERR-API-03');
      return this.plans.replaceCurrent(tx, header, plan);
    });
  }

  /** A plan as the client gets it, read in the caller's transaction; 404 ERR-API-01 for an unknown ID. */
  async view(planId: string, tx: Prisma.TransactionClient): Promise<PlanView> {
    const plan = await this.plans.find(planId, tx);
    if (!plan) throw new VenziniError('ERR-API-01');
    // The parent of an optimal plan is the plan it replaced (TBL-18), not a plan to compare with.
    const optimalId = plan.kind === 'edited' ? plan.parent_plan_id : null;
    const fuels = await this.reference.fuelTypes(tx);
    return toPlanView(plan, {
      optimal: optimalId === null ? null : await this.plans.sums(optimalId, tx),
      compareCosts: (optimal, edited) => this.cost.compare(optimal, edited),
      fuelNames: new Map(fuels.map((f) => [f.fuel_type_id, f.name])),
      latestResourceVersionId: await this.resources.latestVersionId(plan.delivery_day, tx),
    });
  }
}
