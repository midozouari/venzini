import { Module } from '@nestjs/common';
import { CostModule } from '../cost/cost.module';
import { DataModule } from '../data/data.module';
import { ForecastModule } from '../forecast/forecast.module';
import { ResourcesModule } from '../resources/resources.module';
import { RiskModule } from '../risk/risk.module';
import { HardRulePlanValidator } from './engine/validator/plan-validator';
import { PlanLog } from './plan-log';
import { PlanMaker } from './plan-maker';
import { PlanQueue } from './plan-queue';
import { PlanRepository } from './plan.repository';
import { PlanService } from './plan.service';
import { PlanSolver } from './plan-solver';
import { PlanWorkerStarter } from './plan-worker-starter';
import { PlanningInputRepository } from './planning-input.repository';
import { PlansController } from './plans.controller';
import { ReplanService } from './replan.service';
import { PLAN_VALIDATOR } from './routing.tokens';

/**
 * MOD-ROUTE (SDD 5.9.4, ALG-04): the plan service with API-11, API-12 and API-P2, and the plan validator.
 * Plans are calculated in a worker thread (P6-T6), whose planner and cost model are chosen in plan-engine.ts,
 * not here. Depends on Cost, Data, Forecast, Resources and Risk (SDD 5.4); none of them imports Routing.
 */
@Module({
  imports: [CostModule, DataModule, ForecastModule, ResourcesModule, RiskModule],
  controllers: [PlansController],
  providers: [
    { provide: PLAN_VALIDATOR, useClass: HardRulePlanValidator },
    PlanLog,
    PlanQueue,
    PlanSolver,
    PlanWorkerStarter,
    PlanRepository,
    PlanningInputRepository,
    PlanMaker,
    PlanService,
    ReplanService,
  ],
  exports: [PLAN_VALIDATOR, PlanLog, PlanRepository, PlanService, ReplanService],
})
export class RoutingModule {}
