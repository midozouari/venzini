// Prints the P6-T4 routing evaluation as Markdown (pnpm --filter @venzini/api eval:routing): construction
// against local search on SC-01, SC-02, SC-03c and SC-04, TC-AI-03, and the gaps of TC-AI-03b with 4 seeds and
// of the 20 known instances. One part alone: eval:routing scenarios, tc-ai-03, small or known; the parts do not
// depend on each other, so they can run at the same time. The 20 new instances run only when asked for by name
// (new): once, when the search is final. Also only by name, the search without and with the exchange move:
// seeds-small (the 10 instances, 24 seeds) and seeds-tc-ai-03 (4 seeds, or one: seeds-tc-ai-03-42). The numbers go into docs/ai-evaluation.md by hand.
import { Alg05CostCalculator } from '../../src/cost/engine/cost-calculator';
import { InsertionLocalSearchPlanner } from '../../src/routing/engine/insertion-local-search-planner';
import type { SolveOptions } from '../../src/routing/engine/route-planner';
import type { RoutingProblem, RoutingResult } from '../../src/routing/engine/routing-types';
import { compareKeys, type Keys, keysOf } from './result-objective';
import { problemOf, rawInstance, runTcAi03, SCENARIOS, tcAi03Problems } from './routing-instances';
import {
  kindOf,
  knownInstance,
  MORE_INSTANCES,
  newInstance,
  optimumOf,
  SMALL_INSTANCES,
  smallInstance,
} from './small-instances';

const planner = new InsertionLocalSearchPlanner(new Alg05CostCalculator());
const noExchange = new InsertionLocalSearchPlanner(new Alg05CostCalculator(), {
  withoutMoves: ['exchange'],
});

function solve(problem: RoutingProblem, options: SolveOptions = {}, by = planner): RoutingResult {
  const outcome = by.solve(problem, options);
  if (outcome.kind !== 'plan') throw new Error(`missing ${outcome.missing.join()}`);
  return outcome.result;
}

const out: string[] = [];

function scenarios() {
  out.push(
    '| Scenario | Plan | Served | Trips | km | Cost | Key 1 | Key 2 | Evaluations | timeLimited |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
  );
  for (const sc of SCENARIOS) {
    const problem = problemOf(rawInstance(sc));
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
}

function tcAi03() {
  const s = runTcAi03(new Map(SCENARIOS.map((sc) => [sc, rawInstance(sc)])));
  out.push(
    '',
    `TC-AI-03: ${s.plans} plans (${s.stoppedByPreflight} more stopped by ERR-PLAN-01), ${s.violations.length} violations, ${s.worse} worse than construction, ${s.better} better (key 1 ${s.fewerStockouts}, key 2 ${s.lessPriorityLeft}, cost only ${s.cheaper}).`,
    `Stations served ${s.constructionServed} → ${s.served}, unserved ${s.unservedStations}, unserved fuels ${s.unservedFuels}; stockouts ${s.constructionStockouts} → ${s.stockouts}; most evaluations ${s.maxEvaluations}.`,
  );
}

const usd = (nano: number) => `$${(nano / 1e9).toFixed(3)}`;
const SEEDS = [42, 1, 2, 3];
const passes03b = (k: Keys, best: Keys) =>
  k.stockouts === best.stockouts &&
  k.priorityLeft === best.priorityLeft &&
  k.cost <= best.cost * 1.05;

/** The plans of the first `count` instances against their optimum; pass = the TC-AI-03b gate. */
function gaps(
  title: string,
  count: number,
  instance: (i: number) => RoutingProblem,
  seeds: number[],
  by = planner,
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
    const plans = seeds.map((seed) => keysOf(p, solve(p, { seed }, by)));
    const pass = plans.map((k) => passes03b(k, b));
    pass.forEach((ok, s) => (passes[s]! += ok ? 1 : 0));
    const a = plans[0]!;
    out.push(
      `| ${i} | ${kindOf(i)} | ${p.stations.length} | ${p.tankers.length} | ${a.stockouts} / ${b.stockouts} | ${a.priorityLeft} / ${b.priorityLeft} | ${usd(a.cost)} | ${usd(b.cost)} | ${((a.cost / b.cost - 1) * 100).toFixed(2)}% | ${pass.map((ok) => (ok ? 'yes' : 'NO')).join(', ')} |`,
    );
  }
  out.push('', `Passes per seed ${seeds.join(', ')}: ${passes.join(', ')} of ${count}.`);
}

/** The 10 instances with 24 seeds (42 and 1 to 23): passes and misses without and with the exchange move. */
function seedsSmall() {
  const seeds = [42, ...Array.from({ length: 23 }, (_, i) => i + 1)];
  const totals = [0, 0];
  out.push('', '| Instance | Without the exchange | With it |', '| ---: | --- | --- |');
  for (let i = 0; i < SMALL_INSTANCES; i++) {
    const p = smallInstance(i);
    const best = optimumOf(p);
    const cells = [noExchange, planner].map((by, n) => {
      const misses = seeds.flatMap((seed) => {
        const k = keysOf(p, solve(p, { seed }, by));
        return passes03b(k, best)
          ? []
          : [`seed ${seed}: ${((k.cost / best.cost - 1) * 100).toFixed(2)}%`];
      });
      totals[n]! += seeds.length - misses.length;
      return [`${seeds.length - misses.length} of ${seeds.length}`, ...misses].join('; ');
    });
    out.push(`| ${i} | ${cells.join(' | ')} |`);
  }
  out.push('', `Passes: ${totals.join(' → ')} of ${SMALL_INSTANCES * seeds.length}.`);
}

/** The 100 plans of TC-AI-03 with other seeds of the search, without → with the exchange move. */
function seedsTcAi03(seeds: number[]) {
  const problems = tcAi03Problems(new Map(SCENARIOS.map((sc) => [sc, rawInstance(sc)])));
  out.push(
    '',
    '| Seed | Served | Stockouts | Priority left | Cost | Equation 23: better / equal / worse |',
    '| ---: | --- | --- | --- | --- | --- |',
  );
  for (const seed of seeds) {
    const sums = [0, 1].map(() => ({ served: 0, stockouts: 0, priorityLeft: 0, cost: 0 }));
    const change = { better: 0, equal: 0, worse: 0 };
    for (const p of problems) {
      const [before, after] = [noExchange, planner].map((by, n) => {
        const r = solve(p, { seed }, by);
        const k = keysOf(p, r);
        const sum = sums[n]!;
        sum.served += r.routes.reduce((a, x) => a + x.stops.length, 0);
        sum.stockouts += k.stockouts;
        sum.priorityLeft += k.priorityLeft;
        sum.cost += k.cost;
        return k;
      });
      const c = compareKeys(after!, before!);
      change[c < 0 ? 'better' : c > 0 ? 'worse' : 'equal']++;
    }
    const cell = (f: (s: (typeof sums)[number]) => string | number) => sums.map(f).join(' → ');
    out.push(
      `| ${seed} | ${cell((s) => s.served)} | ${cell((s) => s.stockouts)} | ${cell((s) => s.priorityLeft)} | ${cell((s) => usd(s.cost))} | ${change.better} / ${change.equal} / ${change.worse} |`,
    );
  }
}

/** Run only when asked for by name. */
const ON_REQUEST: Record<string, () => void> = {
  new: () => {
    gaps('20 new instances, no exchange:', MORE_INSTANCES, newInstance, [42], noExchange);
    gaps('20 new instances (no gate):', MORE_INSTANCES, newInstance, [42]);
  },
  'seeds-small': seedsSmall,
  'seeds-tc-ai-03': () => seedsTcAi03(SEEDS),
  ...Object.fromEntries(SEEDS.map((s) => [`seeds-tc-ai-03-${s}`, () => seedsTcAi03([s])])),
};
const PARTS: Record<string, () => void> = {
  scenarios,
  'tc-ai-03': tcAi03,
  small: () => gaps('TC-AI-03b, the 10 instances:', SMALL_INSTANCES, smallInstance, SEEDS),
  known: () => gaps('The 20 known instances (no gate):', MORE_INSTANCES, knownInstance, [42]),
};
const asked = process.argv.slice(2);
for (const part of asked.length > 0 ? asked : Object.keys(PARTS)) {
  const run = PARTS[part] ?? ON_REQUEST[part];
  if (!run)
    throw new Error(`Unknown part ${part}: ${Object.keys({ ...PARTS, ...ON_REQUEST }).join(', ')}`);
  run();
}
process.stdout.write(`${out.join('\n')}\n`);
