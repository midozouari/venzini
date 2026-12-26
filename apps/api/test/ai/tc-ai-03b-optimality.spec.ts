// TC-AI-03b (SRS 16.3, SDD 8.2): the plan against the optimum of 10 small instances (small-instances.ts).
// Gate: the projected stockouts and the priority left unserved equal the optimum, the cost is at most 5%
// above it. A miss is reported with its numbers: the instances are never changed or replaced.
//
// Then three of the 20 known instances with the same limit, as regression tests (QA-P6-02), not as new proof that
// the search works on other cases: 14 and 17 are the reason for the exchange move (5.50% and 47.62% above the
// optimum without it), and in 10 the best plan must leave stations out, which none of the 10 above does.
import { describe, expect, it } from 'vitest';
import { Alg05CostCalculator } from '../../src/cost/engine/cost-calculator';
import { InsertionLocalSearchPlanner } from '../../src/routing/engine/insertion-local-search-planner';
import { HardRulePlanValidator } from '../../src/routing/engine/validator/plan-validator';
import { compareKeys, type Keys, keysOf } from './result-objective';
import type { RoutingProblem } from '../../src/routing/engine/routing-types';
import {
  kindOf,
  knownInstance,
  optimumOf,
  SMALL_INSTANCES,
  smallInstance,
} from './small-instances';

const planner = new InsertionLocalSearchPlanner(new Alg05CostCalculator());

/** The gate of TC-AI-03b for one instance; returns the keys of the optimum. */
function expectNearOptimum(problem: RoutingProblem): Keys {
  const outcome = planner.solve(problem);
  if (outcome.kind !== 'plan') throw new Error('expected a plan');
  expect(new HardRulePlanValidator().check(problem, outcome.result)).toEqual([]);
  const plan = keysOf(problem, outcome.result);
  const best = optimumOf(problem);
  expect(compareKeys(plan, best), 'nothing beats the optimum').toBeGreaterThanOrEqual(0);
  expect([plan.stockouts, plan.priorityLeft]).toEqual([best.stockouts, best.priorityLeft]);
  expect(plan.cost / best.cost).toBeLessThanOrEqual(1.05);
  return best;
}

describe('TC-AI-03b: optimality gap on 10 small instances', { timeout: 60_000 }, () => {
  it.each(Array.from({ length: SMALL_INSTANCES }, (_, i) => [i, kindOf(i)] as const))(
    'instance %i (%s): keys 1 and 2 optimal, cost at most 5 percent above',
    (i) => {
      const problem = smallInstance(i);
      expect(problem.stations.length).toBeLessThanOrEqual(8);
      expectNearOptimum(problem);
    },
  );
});

describe('regression: known instances, within the same limit', { timeout: 60_000 }, () => {
  it.each([14, 17])('instance %i: the exchange move finds the cheaper second trip', (i) => {
    expectNearOptimum(knownInstance(i));
  });

  it('instance 10: the best plan leaves stations out, and the search leaves out the same priority', () => {
    expect(expectNearOptimum(knownInstance(10)).priorityLeft).toBeGreaterThan(0);
  });
});
