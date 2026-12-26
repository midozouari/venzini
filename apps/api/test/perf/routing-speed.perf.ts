// P6-T4 speed of the route planner (construction and local search) without the API. Local measurement,
// reported and not asserted. Two profiles: the seed (SC-01) and NFR-24 (100 stations, 10 warehouses, 30
// tankers). Run: pnpm --filter @venzini/api perf:routing (needs pnpm db:up, like the
// other speed scripts, for their shared setup).
import { performance } from 'node:perf_hooks';
import { expect, it } from 'vitest';
import { Alg05CostCalculator } from '../../src/cost/engine/cost-calculator';
import { InsertionLocalSearchPlanner } from '../../src/routing/engine/insertion-local-search-planner';
import { HardRulePlanValidator } from '../../src/routing/engine/validator/plan-validator';
import type { RoutingProblem } from '../../src/routing/engine/routing-types';
import { problemOf, rawInstance } from '../ai/routing-instances';
import { nfr24, quantile } from './routing-perf-kit';

const RUNS = 20;
const planner = new InsertionLocalSearchPlanner(new Alg05CostCalculator());

function measure(label: string, problems: RoutingProblem[]) {
  planner.solve(problems[0]!); // warm-up
  const runs = problems.map((problem) => {
    const started = performance.now();
    const outcome = planner.solve(problem);
    const ms = performance.now() - started;
    if (outcome.kind !== 'plan') throw new Error('expected a plan');
    expect(new HardRulePlanValidator().check(problem, outcome.result)).toEqual([]);
    return { ms, ...outcome.result.stats };
  });
  const ms = runs.map((r) => r.ms);
  const evaluations = runs.map((r) => r.evaluations);
  console.log(
    JSON.stringify({
      label,
      runs: runs.length,
      median_ms: Math.round(quantile(ms, 0.5)),
      p95_ms: Math.round(quantile(ms, 0.95)),
      max_ms: Math.round(Math.max(...ms)),
      median_evaluations: quantile(evaluations, 0.5),
      max_evaluations: Math.max(...evaluations),
      time_limited: runs.filter((r) => r.timeLimited).length,
    }),
  );
}

it('measures the planner on the seed and on the NFR-24 size', () => {
  const seed = problemOf(rawInstance('SC-01'));
  measure(
    'seed (SC-01: 19 stations)',
    Array.from({ length: RUNS }, () => seed),
  );
  measure(
    'NFR-24 (100 stations, 10 warehouses, 30 tankers)',
    Array.from({ length: RUNS }, (_, i) => nfr24(i)),
  );
}, 120_000);
