import { Module } from '@nestjs/common';
import { CostModule } from '../cost/cost.module';
import { COST_CALCULATOR } from '../cost/cost.tokens';
import type { CostCalculator } from '../cost/engine/cost-calculator';
import { InsertionLocalSearchPlanner } from './engine/insertion-local-search-planner';
import { HardRulePlanValidator } from './engine/plan-validator';
import { PLAN_VALIDATOR, ROUTE_PLANNER } from './routing.tokens';

/** Builds the planner with every feasibility rule: the binding never passes a list of rules to remove. */
export const plannerFactory = (cost: CostCalculator) => new InsertionLocalSearchPlanner(cost);

/**
 * MOD-ROUTE (SDD 5.9.4, ALG-04). P6-T1 to P6-T3 (Build 1): the engine bindings only. The plan service,
 * the endpoints (API-11, API-12, API-P2), saving and the worker thread come later. Depends on Cost (SDD 5.4).
 */
@Module({
  imports: [CostModule],
  providers: [
    { provide: ROUTE_PLANNER, useFactory: plannerFactory, inject: [COST_CALCULATOR] },
    { provide: PLAN_VALIDATOR, useClass: HardRulePlanValidator },
  ],
  exports: [ROUTE_PLANNER, PLAN_VALIDATOR],
})
export class RoutingModule {}
