import { Inject, Injectable } from '@nestjs/common';
import {
  DISPLAY_TIME_ZONE,
  displayDay,
  type PlanView,
  TEMPLATE_CATALOG_VERSION,
} from '@venzini/contracts';
import { Clock } from '../core/clock/clock';
import { VenziniError } from '../core/errors/venzini-error';
import { isDayLocked, lockDay } from '../core/prisma/day-lock';
import type { SessionUser } from '../core/security/session-user';
import { COST_CALCULATOR } from '../cost/cost.tokens';
import { ALG05_VERSION, type CostCalculator } from '../cost/engine/cost-calculator';
import { ReferenceDataRepository } from '../data/reference-data.repository';
import { missingForPlan } from '../explanation/plan-reasons';
import type { ForecastEngine } from '../forecast/engine/forecast-engine';
import { addDays } from '../forecast/engine/stat/days';
import { ForecastService } from '../forecast/forecast.service';
import { FORECAST_ENGINE } from '../forecast/forecast.tokens';
import type { Prisma } from '../generated/prisma/client';
import { ResourceService } from '../resources/resource.service';
import { ALG03_VERSION } from '../risk/engine/alg03-risk-scorer';
import type { RiskScorer } from '../risk/engine/risk-scorer';
import { tankKey } from '../risk/network-view';
import { RISK_SCORER } from '../risk/risk.tokens';
import { ALG04_VERSION } from './engine/insertion-local-search-planner';
import type { PlanValidator } from './engine/validator/violation';
import type { PlanOutcome, RoutingProblem, RoutingResult } from './engine/routing-types';
import { PlanLog } from './plan-log';
import { PlanQueue } from './plan-queue';
import { type PlanHeader, PlanRepository } from './plan.repository';
import { type NewPlan, planRows } from './plan-rows';
import { PlanSolver } from './plan-solver';
import { toPlanView } from './plan-view';
import { PlanningInputRepository } from './planning-input.repository';
import {
  type CurrentPlan,
  dataVersion,
  lastPlanDay,
  type PlanningInputs,
  planningProblem,
} from './planning-problem';
import { PLAN_VALIDATOR } from './routing.tokens';

/** plan.model_versions besides the forecast engine and the sentence catalogue (TBL-18). */
const ENGINE_VERSIONS = { risk: ALG03_VERSION, routing: ALG04_VERSION, cost: ALG05_VERSION };

/** A new optimal plan: no parent, nothing decided, nothing fixed by the manager. */
const NEW_PLAN = {
  kind: 'optimal',
  parent_plan_id: null,
  status: 'draft',
  version: 1,
  constraints: { fixed: [], rejected: [] },
} as const satisfies Partial<PlanHeader>;

/** The local date in Tunis, as YYYY-MM-DD: only for a network without any sales. */
const localDate = (at: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: DISPLAY_TIME_ZONE }).format(at);

/** Entry 119: a plan can be made for the 7 forecast days only. */
function checkRange(day: string, firstDay: string): void {
  const last = lastPlanDay(firstDay);
  if (day < firstDay || day > last)
    throw new VenziniError(
      'ERR-VAL-02',
      {
        field: 'Delivery day',
        rule: `must be between ${displayDay(firstDay)} and ${displayDay(last)}`,
      },
      { field: 'delivery_day' },
    );
}

/** SM-01, BR-30: no new plan once a delivery of the day is decided; no approval is ever lost. */
function refuseDecided(day: string, current: CurrentPlan | null, locked: boolean): void {
  const params = { day: displayDay(day) };
  if (locked || current?.status === 'decided') throw new VenziniError('ERR-VAL-04', params);
  if (current?.status === 'partly_decided')
    throw new VenziniError('ERR-VAL-04', params, { variant: 'partly_decided' });
}

const samePlan = (a: CurrentPlan | null, b: CurrentPlan | null) =>
  a?.plan_id === b?.plan_id && a?.version === b?.version;

/** ERR-PLAN-01 naming every missing resource (FR-39). */
function resourcesMissing(
  inputs: PlanningInputs,
  problem: RoutingProblem,
  missing: Extract<PlanOutcome, { kind: 'missing' }>['missing'],
): VenziniError {
  const needed = new Set(problem.stations.flatMap((s) => s.fuels.map((f) => f.fuelTypeId)));
  return new VenziniError('ERR-PLAN-01', {
    missing: missingForPlan(
      missing,
      inputs.fuels.filter((f) => needed.has(f.fuel_type_id)).map((f) => f.name),
      inputs.warehouses.map((w) => w.warehouse_id),
    ),
    day: displayDay(inputs.day),
  });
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
    private readonly inputs: PlanningInputRepository,
    private readonly plans: PlanRepository,
    private readonly reference: ReferenceDataRepository,
    private readonly forecasts: ForecastService,
    @Inject(FORECAST_ENGINE) private readonly forecastEngine: ForecastEngine,
    @Inject(RISK_SCORER) private readonly scorer: RiskScorer,
    private readonly solver: PlanSolver,
    @Inject(PLAN_VALIDATOR) private readonly validator: PlanValidator,
    @Inject(COST_CALCULATOR) private readonly cost: CostCalculator,
    private readonly resources: ResourceService,
    private readonly log: PlanLog,
    private readonly clock: Clock,
  ) {}

  /** API-11: refused at once for a wrong or decided day; otherwise waits for its turn. */
  async generate(day: string, actor: SessionUser): Promise<PlanView> {
    checkRange(day, await this.firstDay());
    refuseDecided(day, await this.plans.current(day), false);
    return this.queue.run(() => this.make(day, actor));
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

  /** Day 1 of the forecasts: the latest sales date + 1. */
  private async firstDay(): Promise<string> {
    return addDays((await this.reference.latestSalesDate()) ?? localDate(this.clock.now()), 1);
  }

  /** One generation, alone in the queue. */
  private async make(day: string, actor: SessionUser): Promise<PlanView> {
    const firstDay = await this.firstDay();
    checkRange(day, firstDay);
    const inputs = await this.inputs.read(day, firstDay, this.clock.now());
    refuseDecided(day, inputs.current, inputs.resources?.locked ?? false);
    if (!inputs.resources) throw new VenziniError('ERR-PLAN-02', { day: displayDay(day) });

    const levels = new Set(
      inputs.stations.flatMap((s) =>
        s.tanks
          .filter((t) => t.current_level_l !== null)
          .map((t) => tankKey(s.station_id, t.fuel_type_id)),
      ),
    );
    const forecasts = await this.forecasts.latestForecasts(
      inputs.stations,
      inputs.fuels.map((f) => ({ id: f.fuel_type_id, name: f.name })),
      (station, fuel) => levels.has(tankKey(station, fuel)),
    );
    const planning = planningProblem(inputs, inputs.resources, forecasts, this.scorer);

    const start = performance.now();
    const outcome = await this.solver.solve(planning.problem);
    const runtime_ms = Math.round(performance.now() - start);
    if (outcome.kind === 'missing')
      throw resourcesMissing(inputs, planning.problem, outcome.missing);

    const header = {
      delivery_day: day,
      resource_version_id: inputs.resources.resource_version_id,
      data_version: dataVersion(inputs, forecasts),
      model_versions: {
        forecast: this.forecastEngine.modelVersion,
        ...ENGINE_VERSIONS,
        templates: TEMPLATE_CATALOG_VERSION,
      },
    };
    const line = { ...header, runtime_ms, ...summaryOf(outcome.result) };
    const violations = this.validator.check(planning.problem, outcome.result);
    if (violations.length > 0) {
      this.log.withheld({ plan_id: null, ...line }, violations);
      throw new VenziniError('ERR-SYS-02');
    }

    const rows = planRows(inputs, planning, forecasts, outcome.result);
    const planId = await this.write(
      {
        ...header,
        created_by: actor.id,
        created_at: this.clock.now(),
        inputs: planning.problem,
        ...NEW_PLAN,
      },
      rows,
      inputs.current,
    );
    this.log.stored({ plan_id: planId, ...line });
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

const summaryOf = (result: RoutingResult) => ({
  routes: result.routes.length,
  unserved_count: result.unserved.length,
  time_limited: result.stats.timeLimited,
});
