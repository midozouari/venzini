// TC-AI-03b (SRS 16.3, SDD 8.2): the plan against the optimum of 10 small instances (small-instances.ts).
// Gate: the projected stockouts and the priority left unserved equal the optimum, the cost is at most 5%
// above it. A miss is reported with its numbers: the instances are never changed or replaced.
import { describe, expect, it } from 'vitest';
import { Alg05CostCalculator } from '../../src/cost/engine/cost-calculator';
import { InsertionLocalSearchPlanner } from '../../src/routing/engine/insertion-local-search-planner';
import { HardRulePlanValidator } from '../../src/routing/engine/plan-validator';
import { compareKeys, keysOf } from './result-objective';
import { kindOf, optimumOf, SMALL_INSTANCES, smallInstance } from './small-instances';

const planner = new InsertionLocalSearchPlanner(new Alg05CostCalculator());

describe('TC-AI-03b: optimality gap on 10 small instances', { timeout: 60_000 }, () => {
  it.each(Array.from({ length: SMALL_INSTANCES }, (_, i) => [i, kindOf(i)] as const))(
    'instance %i (%s): keys 1 and 2 optimal, cost at most 5 percent above',
    (i) => {
      const problem = smallInstance(i);
      expect(problem.stations.length).toBeLessThanOrEqual(8);
      const outcome = planner.solve(problem);
      if (outcome.kind !== 'plan') throw new Error('expected a plan');
      expect(new HardRulePlanValidator().check(problem, outcome.result)).toEqual([]);
      const plan = keysOf(problem, outcome.result);
      const best = optimumOf(problem);
      expect(compareKeys(plan, best), 'nothing beats the optimum').toBeGreaterThanOrEqual(0);
      expect([plan.stockouts, plan.priorityLeft]).toEqual([best.stockouts, best.priorityLeft]);
      expect(plan.cost / best.cost).toBeLessThanOrEqual(1.05);
    },
  );
});
