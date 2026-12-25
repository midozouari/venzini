import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { Alg05CostCalculator } from '../cost/engine/cost-calculator';
import { kitProblem, oneDepot } from '../testing/routing-kit';
import { InsertionLocalSearchPlanner } from './engine/insertion-local-search-planner';
import { HardRulePlanValidator, type PlanValidator } from './engine/plan-validator';
import type { RoutePlanner } from './engine/route-planner';
import { plannerFactory, RoutingModule } from './routing.module';
import { PLAN_VALIDATOR, ROUTE_PLANNER } from './routing.tokens';

describe('RoutingModule', () => {
  it('binds ROUTE_PLANNER and PLAN_VALIDATOR and exports both', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [RoutingModule] }).compile();
    expect(moduleRef.get<RoutePlanner>(ROUTE_PLANNER)).toBeInstanceOf(InsertionLocalSearchPlanner);
    expect(moduleRef.get<PlanValidator>(PLAN_VALIDATOR)).toBeInstanceOf(HardRulePlanValidator);
    expect(Reflect.getMetadata('exports', RoutingModule)).toEqual([ROUTE_PLANNER, PLAN_VALIDATOR]);
  }, 30_000); // Nest loads its own files at the first compile: 2 s alone, over 5 s on a busy computer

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
