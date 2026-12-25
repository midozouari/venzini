import { describe, expect, it } from 'vitest';
import { COST_CALCULATOR } from '../cost/cost.tokens';
import { Alg05CostCalculator } from '../cost/engine/cost-calculator';
import { kitProblem, oneDepot } from '../testing/routing-kit';
import { InsertionLocalSearchPlanner } from './engine/insertion-local-search-planner';
import { HardRulePlanValidator } from './engine/plan-validator';
import { plannerFactory } from './plan-engine';
import { RoutingModule } from './routing.module';
import { PLAN_VALIDATOR, ROUTE_PLANNER } from './routing.tokens';

describe('RoutingModule', () => {
  it('binds ROUTE_PLANNER and PLAN_VALIDATOR and exports both', () => {
    // Read from the module's metadata: since P6-T5 building the module needs the database (DataModule).
    const providers = Reflect.getMetadata('providers', RoutingModule) as unknown[];
    expect(providers).toContainEqual({
      provide: ROUTE_PLANNER,
      useFactory: plannerFactory,
      inject: [COST_CALCULATOR],
    });
    expect(plannerFactory(new Alg05CostCalculator())).toBeInstanceOf(InsertionLocalSearchPlanner);
    expect(providers).toContainEqual({ provide: PLAN_VALIDATOR, useClass: HardRulePlanValidator });
    expect(Reflect.getMetadata('exports', RoutingModule)).toEqual([ROUTE_PLANNER, PLAN_VALIDATOR]);
  });

  it('builds the planner with every feasibility rule (the binding never removes one)', () => {
    expect(plannerFactory.length).toBe(1); // the cost calculator only: no list of rules to remove
    // A station that only fits by breaking its window: the bound planner leaves it unserved.
    const problem = kitProblem(
      oneDepot([
        { id: 'S1', x: 100, y: 0, fuels: [{ fuel: 'P95', litres: 1000 }], close: 5 * 60 + 30 },
      ]),
    );
    const outcome = plannerFactory(new Alg05CostCalculator()).solve(problem);
    expect(outcome.kind === 'plan' && outcome.result.unserved.map((u) => u.reason.code)).toEqual([
      'window',
    ]);
  });
});
