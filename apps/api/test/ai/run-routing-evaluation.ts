// Prints the P6-T4 routing evaluation as Markdown (pnpm --filter @venzini/api eval:routing): construction
// against local search on SC-01, SC-02, SC-03c and SC-04, TC-AI-03, the gaps of TC-AI-03b with 4 seeds, and the 20 new
// instances. The numbers go
// into docs/ai-evaluation.md by hand.
import { Alg05CostCalculator } from '../../src/cost/engine/cost-calculator';
import { InsertionLocalSearchPlanner } from '../../src/routing/engine/insertion-local-search-planner';
import type { SolveOptions } from '../../src/routing/engine/route-planner';
import type { RoutingProblem, RoutingResult } from '../../src/routing/engine/routing-types';
import { keysOf } from './result-objective';
import { problemOf, rawInstance, runTcAi03, SCENARIOS } from './routing-instances';
import {
  kindOf,
  NEW_INSTANCES,
  newInstance,
  optimumOf,
  SMALL_INSTANCES,
  smallInstance,
} from './small-instances';

const planner = new InsertionLocalSearchPlanner(new Alg05CostCalculator());

function solve(problem: RoutingProblem, options: SolveOptions = {}): RoutingResult {
  const outcome = planner.solve(problem, options);
  if (outcome.kind !== 'plan') throw new Error(`missing ${outcome.missing.join()}`);
  return outcome.result;
}

const out = [
  '| Scenario | Plan | Served | Trips | km | Cost | Key 1 | Key 2 | Evaluations | timeLimited |',
  '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
];
const raws = new Map(SCENARIOS.map((sc) => [sc, rawInstance(sc)]));
for (const [sc, raw] of raws) {
  const problem = problemOf(raw);
  const asked = problem.stations.filter((s) => s.fuels.length > 0).length;
  for (const [label, r] of [
    ['construction', solve(problem, { maxEvals: 0 })],
    ['search', solve(problem)],
  ] as const) {
    const k = keysOf(problem, r);
    const served = r.routes.reduce((n, x) => n + x.stops.length, 0);
    out.push(
      `| ${sc} | ${label} | ${served} of ${asked} | ${r.routes.length} | ${(r.totals.kmHundredths / 100).toFixed(2)} | $${r.cost!.storedUsd.toFixed(3)} | ${k.stockouts} | ${k.priorityLeft} | ${r.stats.evaluations} | ${String(r.stats.timeLimited)} |`,
    );
  }
}
const s = runTcAi03(raws);
out.push(
  '',
  `TC-AI-03: ${s.plans} plans (${s.stoppedByPreflight} more stopped by ERR-PLAN-01), ${s.violations.length} violations, ${s.worse} worse than construction, ${s.better} better (key 1 ${s.fewerStockouts}, key 2 ${s.lessPriorityLeft}, cost only ${s.cheaper}).`,
  `Stations served ${s.constructionServed} → ${s.served}, unserved ${s.unservedStations}, unserved fuels ${s.unservedFuels}; stockouts ${s.constructionStockouts} → ${s.stockouts}; most evaluations ${s.maxEvaluations}.`,
);

const usd = (nano: number) => `$${(nano / 1e9).toFixed(3)}`;
const SEEDS = [42, 1, 2, 3];
/** The plans of the first `count` instances against their optimum; pass = the TC-AI-03b gate. */
function gaps(
  title: string,
  count: number,
  instance: (i: number) => RoutingProblem,
  seeds: number[],
) {
  const passes = seeds.map(() => 0);
  out.push(
    '',
    title,
    '',
    '| Instance | Kind | Stations | Tankers | Stockouts plan / optimum | Priority left plan / optimum | Cost plan | Cost optimum | Gap | Pass per seed |',
    '| ---: | --- | ---: | ---: | --- | --- | ---: | ---: | ---: | --- |',
  );
  for (let i = 0; i < count; i++) {
    const p = instance(i);
    const b = optimumOf(p);
    const plans = seeds.map((seed) => keysOf(p, solve(p, { seed })));
    const pass = plans.map(
      (k) =>
        k.stockouts === b.stockouts && k.priorityLeft === b.priorityLeft && k.cost <= b.cost * 1.05,
    );
    pass.forEach((ok, s) => (passes[s]! += ok ? 1 : 0));
    const a = plans[0]!;
    out.push(
      `| ${i} | ${kindOf(i)} | ${p.stations.length} | ${p.tankers.length} | ${a.stockouts} / ${b.stockouts} | ${a.priorityLeft} / ${b.priorityLeft} | ${usd(a.cost)} | ${usd(b.cost)} | ${((a.cost / b.cost - 1) * 100).toFixed(2)}% | ${pass.map((ok) => (ok ? 'yes' : 'NO')).join(', ')} |`,
    );
  }
  out.push('', `Passes per seed ${seeds.join(', ')}: ${passes.join(', ')} of ${count}.`);
}
gaps('TC-AI-03b, the 10 instances:', SMALL_INSTANCES, smallInstance, SEEDS);
gaps('20 new instances (no gate):', NEW_INSTANCES, newInstance, [42]);
process.stdout.write(`${out.join('\n')}\n`);
