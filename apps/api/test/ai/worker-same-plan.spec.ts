// P6-T6: the worker thread gives exactly the plan of the engine called directly (NFR-13), on the scenarios of
// TC-AI-03 (SC-03 as SC-03c, the variant that gives a plan). Copying to and from the thread loses nothing.
import { afterAll, expect, it } from 'vitest';
import type { AppConfig } from '../../src/core/config/config.schema';
import { HardRulePlanValidator } from '../../src/routing/engine/validator/plan-validator';
import type { RoutingProblem } from '../../src/routing/engine/routing-types';
import { createPlanner } from '../../src/routing/plan-engine';
import { PlanSolver } from '../../src/routing/plan-solver';
import { TsPlanWorkerStarter } from '../../src/testing/ts-plan-worker-starter';
import { problemOf, rawInstance, SCENARIOS } from './routing-instances';

const starter = new TsPlanWorkerStarter();
const solverWith = (timeLimitMs: number) =>
  new PlanSolver(starter, {
    routing: { seed: 42, maxEvals: 200_000, timeLimitMs },
  } as AppConfig);
/** The engine called directly, never stopped by time. */
const directly = (problem: RoutingProblem) =>
  createPlanner().solve(problem, { seed: 42, maxEvals: 200_000 });

afterAll(() => expect(starter.running.size).toBe(0));

it.each(SCENARIOS)(
  '%s: same plan from the worker and from the engine',
  async (sc) => {
    const problem = problemOf(rawInstance(sc));
    const direct = directly(problem);
    expect(direct.kind === 'plan' && direct.result.stats.timeLimited).toBe(false);
    // 25 s, so that a slow computer never stops the search by time.
    expect(await solverWith(25_000).solve(problem)).toStrictEqual(direct);
  },
  60_000,
);

it('SC-01 with a limit of 1 ms: stopped early, a complete and valid plan', async () => {
  const problem = problemOf(rawInstance('SC-01'));
  const whole = directly(problem);
  const outcome = await solverWith(1).solve(problem);
  if (outcome.kind !== 'plan' || whole.kind !== 'plan') throw new Error('expected a plan');
  expect(outcome.result.stats.timeLimited).toBe(true);
  expect(outcome.result.stats.evaluations).toBeLessThan(whole.result.stats.evaluations);
  expect(new HardRulePlanValidator().check(problem, outcome.result)).toEqual([]);
}, 60_000);
