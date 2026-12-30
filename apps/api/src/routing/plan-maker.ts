import { Inject, Injectable } from '@nestjs/common';
import { DISPLAY_TIME_ZONE, displayDay, TEMPLATE_CATALOG_VERSION } from '@venzini/contracts';
import { Clock } from '../core/clock/clock';
import { VenziniError } from '../core/errors/venzini-error';
import { ALG05_VERSION } from '../cost/engine/cost-calculator';
import { ReferenceDataRepository } from '../data/reference-data.repository';
import {
  dayRefusal,
  type FixedRefusal,
  fixedRefusalText,
  missingDataText,
  missingForPlan,
  tankRefusal,
  unservedReason,
} from '../explanation/plan-reasons';
import type { ForecastEngine } from '../forecast/engine/forecast-engine';
import { addDays } from '../forecast/engine/stat/days';
import { ForecastService } from '../forecast/forecast.service';
import { FORECAST_ENGINE } from '../forecast/forecast.tokens';
import { ALG03_VERSION } from '../risk/engine/alg03-risk-scorer';
import type { RiskScorer } from '../risk/engine/risk-scorer';
import { tankKey } from '../risk/network-view';
import { RISK_SCORER } from '../risk/risk.tokens';
import { ALG04_VERSION } from './engine/insertion-local-search-planner';
import type {
  FuelRequest,
  PlanOutcome,
  RoutingProblem,
  RoutingResult,
} from './engine/routing-types';
import type { PlanValidator } from './engine/validator/violation';
import type { PlanConstraints } from './plan-inputs';
import { PlanLog, type PlanningLine } from './plan-log';
import { type NewPlan, planRows } from './plan-rows';
import { PlanSolver } from './plan-solver';
import type { PlanHeader } from './plan.repository';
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

/** The local date in Tunis, as YYYY-MM-DD: only for a network without any sales. */
const localDate = (at: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: DISPLAY_TIME_ZONE }).format(at);

/** What a plan is made for; it decides the text when none is possible. */
export type PlanPurpose = 'new_plan' | 'quantity' | 'rejection';

/** What the caller adds to a calculated plan before it is stored. */
type CallerHeader = 'kind' | 'parent_plan_id' | 'status' | 'version' | 'created_by';

/** A calculated and checked plan, not stored yet. */
export interface MadePlan {
  header: Omit<PlanHeader, CallerHeader>;
  rows: NewPlan;
  line: Omit<PlanningLine, 'plan_id'>;
}

type Missing = Extract<PlanOutcome, { kind: 'missing' }>['missing'];

const summaryOf = (result: RoutingResult) => ({
  routes: result.routes.length,
  unserved_count: result.unserved.length,
  time_limited: result.stats.timeLimited,
});

/** The missing resources, all named (FR-39). */
function missingText(inputs: PlanningInputs, problem: RoutingProblem, missing: Missing): string {
  const needed = new Set(problem.stations.flatMap((s) => s.fuels.map((f) => f.fuelTypeId)));
  return missingForPlan(
    missing,
    inputs.fuels.filter((f) => needed.has(f.fuel_type_id)).map((f) => f.name),
    inputs.warehouses.map((w) => w.warehouse_id),
  );
}

/** Eq. 36: why fixed litres do not go into the tank as it is now; null when they do. */
function tankProblem(fuel: FuelRequest | undefined, litres: number): string | null {
  if (!fuel) return tankRefusal(null);
  const freeL = Math.max(0, fuel.capacityL - fuel.levelL);
  return litres > freeL ? tankRefusal(freeL) : null;
}

/**
 * Makes a plan without storing it (SEQ-02): a snapshot of the newest data, the forecasts, the risks, the routing
 * engine in its worker and the PlanValidator, all outside any write transaction. Shared by a new plan (API-11) and by
 * the re-plans after a quantity edit or a rejection (P7), which give the manager's constraints.
 */
@Injectable()
export class PlanMaker {
  constructor(
    private readonly inputs: PlanningInputRepository,
    private readonly reference: ReferenceDataRepository,
    private readonly forecasts: ForecastService,
    @Inject(FORECAST_ENGINE) private readonly forecastEngine: ForecastEngine,
    @Inject(RISK_SCORER) private readonly scorer: RiskScorer,
    private readonly solver: PlanSolver,
    @Inject(PLAN_VALIDATOR) private readonly validator: PlanValidator,
    private readonly log: PlanLog,
    private readonly clock: Clock,
  ) {}

  /**
   * Entry 119: a plan can be made for the 7 forecast days only. Returns the first one. For a new plan the manager
   * chose the day, so the error names the field; the day of a re-plan is the one of its plan, so ERR-PLAN-03 says it.
   * A database without data comes first: no other day would help.
   */
  async checkRange(day: string, purpose: PlanPurpose = 'new_plan'): Promise<string> {
    const missing = await this.inputs.missingData(this.clock.now());
    if (missing.length > 0) throw this.nothing(missingDataText(missing), day, purpose);
    // Day 1 of the forecasts: the latest sales date + 1.
    const latest = (await this.reference.latestSalesDate()) ?? localDate(this.clock.now());
    const firstDay = addDays(latest, 1);
    const last = lastPlanDay(firstDay);
    if (day >= firstDay && day <= last) return firstDay;
    if (purpose !== 'new_plan') throw this.noPlan(dayRefusal(firstDay, last), purpose);
    throw new VenziniError(
      'ERR-VAL-02',
      {
        field: 'Delivery day',
        rule: `must be between ${displayDay(firstDay)} and ${displayDay(last)}`,
      },
      { field: 'delivery_day' },
    );
  }

  /** `check` sees the day's plan and lock of the same snapshot, before anything is calculated. */
  async make(
    day: string,
    constraints: PlanConstraints,
    purpose: PlanPurpose,
    check: (current: CurrentPlan | null, locked: boolean) => void = () => undefined,
  ): Promise<MadePlan> {
    const firstDay = await this.checkRange(day, purpose);
    const inputs = await this.inputs.read(day, firstDay, this.clock.now());
    check(inputs.current, inputs.resources?.locked ?? false);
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
    const planning = planningProblem(inputs, inputs.resources, forecasts, this.scorer, constraints);
    const { problem } = planning;
    this.refuseTanks(inputs, problem, constraints, purpose);

    const start = performance.now();
    const outcome = await this.solver.solve(problem);
    const runtime_ms = Math.round(performance.now() - start);
    if (outcome.kind === 'missing') {
      throw this.nothing(missingText(inputs, problem, outcome.missing), day, purpose);
    }
    this.refuseLeftOut(inputs, problem, outcome.result, purpose);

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
    const violations = this.validator.check(problem, outcome.result);
    if (violations.length > 0) {
      this.log.withheld({ plan_id: null, ...line }, violations);
      throw new VenziniError('ERR-SYS-02');
    }
    return {
      header: { ...header, created_at: this.clock.now(), inputs: problem, constraints },
      rows: planRows(inputs, planning, forecasts, outcome.result, constraints),
      line,
    };
  }

  /** What is missing (FR-39): ERR-PLAN-01 for a new plan, ERR-PLAN-03 for a re-plan. */
  private nothing(missing: string, day: string, purpose: PlanPurpose): VenziniError {
    if (purpose !== 'new_plan') return this.noPlan(missing, purpose);
    return new VenziniError('ERR-PLAN-01', { missing, day: displayDay(day) });
  }

  /** ERR-PLAN-03 with the first text or the one of a rejection. */
  private noPlan(constraint: string, purpose: PlanPurpose): VenziniError {
    return purpose === 'rejection'
      ? new VenziniError('ERR-PLAN-03', { constraint }, { variant: 'rejection' })
      : new VenziniError('ERR-PLAN-03', { constraint });
  }

  private refuse(
    inputs: PlanningInputs,
    purpose: PlanPurpose,
    left: readonly Omit<FixedRefusal, 'fuel'>[],
  ): void {
    if (left.length === 0) return;
    const names = new Map(inputs.fuels.map((f) => [f.fuel_type_id, f.name]));
    const named = left.map((l) => ({ ...l, fuel: names.get(l.fuelTypeId) ?? l.fuelTypeId }));
    throw this.noPlan(fixedRefusalText(named), purpose);
  }

  /** Fixed litres that the tank of the newest data cannot take (BR-04): known before any calculation. */
  private refuseTanks(
    inputs: PlanningInputs,
    problem: RoutingProblem,
    { fixed }: PlanConstraints,
    purpose: PlanPurpose,
  ): void {
    this.refuse(
      inputs,
      purpose,
      fixed.flatMap(({ station_id, fuel_type_id, litres }) => {
        if (litres === 0) return [];
        const station = problem.stations.find((s) => s.stationId === station_id);
        const fuel = station?.fuels.find((f) => f.fuelTypeId === fuel_type_id);
        const reason = tankProblem(fuel, litres);
        return reason ? [{ stationId: station_id, fuelTypeId: fuel_type_id, litres, reason }] : [];
      }),
    );
  }

  /** Fixed litres the engine could not deliver exactly (FR-59): no plan, and the reason of each. */
  private refuseLeftOut(
    inputs: PlanningInputs,
    problem: RoutingProblem,
    { unserved }: RoutingResult,
    purpose: PlanPurpose,
  ): void {
    const names = new Map(inputs.fuels.map((f) => [f.fuel_type_id, f.name]));
    const fixed = new Map(
      problem.stations.flatMap((s) =>
        s.fuels.map((f) => [tankKey(s.stationId, f.fuelTypeId), f.fixedL ?? 0] as const),
      ),
    );
    this.refuse(
      inputs,
      purpose,
      unserved.flatMap(({ stationId, fuelTypeId, reason }) => {
        const litres = fixed.get(tankKey(stationId, fuelTypeId))!;
        if (litres === 0) return [];
        const text = unservedReason(reason, names.get(fuelTypeId) ?? fuelTypeId);
        return [{ stationId, fuelTypeId, litres, reason: text }];
      }),
    );
  }
}
