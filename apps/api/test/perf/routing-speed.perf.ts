// P6-T4 speed of the route planner (construction and local search) without the API. Local measurement,
// reported and not asserted. Two profiles: the seed (SC-01) and NFR-24 (100 stations, 10 warehouses, 30
// tankers). Run: pnpm --filter @venzini/api perf:routing (needs pnpm db:up, like the
// other speed scripts, for their shared setup).
import { performance } from 'node:perf_hooks';
import { rngFor } from '@venzini/sample-data';
import { expect, it } from 'vitest';
import { Alg05CostCalculator } from '../../src/cost/engine/cost-calculator';
import { InsertionLocalSearchPlanner } from '../../src/routing/engine/insertion-local-search-planner';
import { HardRulePlanValidator } from '../../src/routing/engine/plan-validator';
import type { RoutingProblem } from '../../src/routing/engine/routing-types';
import { kitProblem } from '../../src/testing/routing-kit';
import { problemOf, rawInstance } from '../ai/routing-instances';

const RUNS = 20;
const planner = new InsertionLocalSearchPlanner(new Alg05CostCalculator());

/** Instance i of the NFR-24 size: points on 200 × 200 km, one or two fuels, stock for about every order. */
function nfr24(i: number): RoutingProblem {
  const rng = rngFor('routing-speed', i);
  const warehouses = Array.from({ length: 10 }, (_, w) => ({
    id: `W${String(w + 1).padStart(2, '0')}`,
    x: rng.int(-100, 100),
    y: rng.int(-100, 100),
    stock: { P95: rng.int(40, 120) * 1000, DIESEL: rng.int(40, 120) * 1000 },
  }));
  const tankers = Array.from({ length: 30 }, (_, t) => ({
    id: `T${String(t + 1).padStart(2, '0')}`,
    home: warehouses[t % 10]!.id,
    sizes: [10_000, 10_000, 10_000],
    consumption: rng.int(28, 38) / 100,
  }));
  return kitProblem({
    warehouses,
    stations: Array.from({ length: 100 }, (_, s) => {
      const open = rng.int(300, 600);
      return {
        id: `S${String(s + 1).padStart(3, '0')}`,
        x: rng.int(-100, 100),
        y: rng.int(-100, 100),
        fuels: [
          { fuel: 'P95', litres: rng.int(20, 120) * 100, hours: rng.int(6, 120) },
          ...(rng.chance(0.5)
            ? [{ fuel: 'DIESEL', litres: rng.int(20, 80) * 100, hours: 100 }]
            : []),
        ],
        ...(rng.chance(1 / 3) ? { open, close: open + rng.int(120, 300) } : {}),
      };
    }),
    tankers,
    drivers: Object.fromEntries(tankers.map((t) => [t.id.replace('T', 'D'), t.home])),
  });
}

const quantile = (values: number[], q: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]!;
};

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
