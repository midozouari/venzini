import { Module } from '@nestjs/common';
import { CostModule } from '../cost/cost.module';
import { COST_CALCULATOR } from '../cost/cost.tokens';
import { DataModule } from '../data/data.module';
import { ForecastModule } from '../forecast/forecast.module';
import { ResourcesModule } from '../resources/resources.module';
import { RiskModule } from '../risk/risk.module';
import { HardRulePlanValidator } from './engine/plan-validator';
import { plannerFactory } from './plan-engine';
import { PlanLog } from './plan-log';
import { PlanQueue } from './plan-queue';
import { PlanRepository } from './plan.repository';
import { PlanService } from './plan.service';
import { PlanSolver } from './plan-solver';
import { PlanWorkerStarter } from './plan-worker-starter';
import { PlanningInputRepository } from './planning-input.repository';
import { PlansController } from './plans.controller';
import { PLAN_VALIDATOR, ROUTE_PLANNER } from './routing.tokens';

/**
 * MOD-ROUTE (SDD 5.9.4, ALG-04): the engine bindings, and since P6-T5 the plan service with API-11, API-12
 * and API-P2. Plans are calculated in a worker thread (P6-T6), which builds
 * its planner with the same factory as ROUTE_PLANNER. Depends on Cost, Data, Forecast, Resources and Risk
 * (SDD 5.4); none of them imports Routing.
 */
@Module({
  imports: [CostModule, DataModule, ForecastModule, ResourcesModule, RiskModule],
  controllers: [PlansController],
  providers: [
    { provide: ROUTE_PLANNER, useFactory: plannerFactory, inject: [COST_CALCULATOR] },
    { provide: PLAN_VALIDATOR, useClass: HardRulePlanValidator },
    PlanLog,
    PlanQueue,
    PlanSolver,
    PlanWorkerStarter,
    PlanRepository,
    PlanningInputRepository,
    PlanService,
  ],
  exports: [ROUTE_PLANNER, PLAN_VALIDATOR],
})
export class RoutingModule {}
