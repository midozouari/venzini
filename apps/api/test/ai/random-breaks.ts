// Plans broken at random, for the PlanValidator (P7 Build 1): one to three changes anywhere in a valid plan or
// in its problem (a number moved, an ID replaced, a value emptied, a list item removed, doubled or swapped).
import { createHash } from 'node:crypto';
import { type Rng, rngFor } from '@venzini/sample-data';
import type { RoutingProblem, RoutingResult } from '../../src/routing/engine/routing-types';
import type { PlanValidator } from '../../src/routing/engine/validator/violation';
import { createPlanner } from '../../src/routing/plan-engine';
import { problemOf, rawInstance, SCENARIOS, tcAi03Problems } from './routing-instances';
import { SMALL_INSTANCES, smallInstance } from './small-instances';

type Node = Record<string | number, unknown>;
interface Place {
  parent: Node;
  key: string | number;
}

/** Every value inside `node`, the distance matrix left out: it is most of the problem and rarely matters. */
function places(node: unknown, out: Place[] = []): Place[] {
  if (typeof node !== 'object' || node === null) return out;
  // Sorted, so the same breaks are drawn whatever the order the engine writes its keys in.
  const keys = Array.isArray(node)
    ? node.keys()
    : Object.keys(node).sort((a, b) => a.localeCompare(b));
  for (const key of keys) {
    if (key === 'matrix') continue;
    out.push({ parent: node as Node, key });
    places((node as Node)[key], out);
  }
  return out;
}

function changeNumber(rng: Rng, value: number): number {
  const by = rng.pick([1, -1, 100, -100, 1000, 60, -60, -value]);
  return value + by;
}

function changeList(rng: Rng, list: unknown[]): void {
  const at = rng.int(0, Math.max(0, list.length - 1));
  const kind = rng.int(0, 2);
  if (kind === 0) list.splice(at, 1);
  else if (kind === 1 && list.length > 0) list.push(structuredClone(list[at]));
  else list.reverse();
}

function change(rng: Rng, { parent, key }: Place, ids: readonly string[]): void {
  const value = parent[key];
  if (Array.isArray(value)) return changeList(rng, value);
  if (typeof value === 'number') parent[key] = changeNumber(rng, value);
  else if (typeof value === 'string') parent[key] = rng.pick(ids);
  // A list of the engine never holds null, and only a cost can be emptied.
  else if (key === 'cost') parent[key] = null;
}

/** A copy of the plan and its problem with one to three random changes. */
export function randomlyBroken(
  rng: Rng,
  problem: RoutingProblem,
  result: RoutingResult,
): { problem: RoutingProblem; result: RoutingResult } {
  const broken = structuredClone({ problem, result });
  const ids = [
    ...problem.stations.map((s) => s.stationId),
    ...problem.warehouses.map((w) => w.warehouseId),
    ...problem.tankers.map((t) => t.tankerId),
    ...problem.stations.flatMap((s) => s.fuels.map((f) => f.fuelTypeId)),
  ];
  for (let n = rng.int(1, 3); n > 0; n--) {
    const side = rng.chance(0.65) ? broken.result : broken.problem;
    change(rng, rng.pick(places(side)), ids);
  }
  return broken;
}

/** The number of random breaks and the plans they start from: 4 scenarios, 10 small instances, 26 variants. */
export const BREAKS = 6000;

/** What a validator answers on `BREAKS` broken plans: a fingerprint of every answer, and how often each rule. */
export function answersOnBreaks(check: PlanValidator['check']): {
  fingerprint: string;
  valid: number;
  rules: Record<string, number>;
} {
  const raws = new Map(SCENARIOS.map((s) => [s, rawInstance(s)] as const));
  const plans = [
    ...SCENARIOS.map((s) => problemOf(raws.get(s)!)),
    ...Array.from({ length: SMALL_INSTANCES }, (_, i) => smallInstance(i)),
    ...tcAi03Problems(raws).slice(0, 26),
  ].map((problem) => {
    const outcome = createPlanner().solve(problem);
    if (outcome.kind !== 'plan') throw new Error('expected a plan');
    return { problem, result: outcome.result };
  });
  const hash = createHash('sha256');
  const rules: Record<string, number> = {};
  let valid = 0;
  for (let i = 0; i < BREAKS; i++) {
    const { problem, result } = plans[i % plans.length]!;
    const broken = randomlyBroken(rngFor('validator-breaks', i), problem, result);
    const found = check(broken.problem, broken.result);
    hash.update(JSON.stringify(found.map((v) => [v.rule, v.detail])));
    if (found.length === 0) valid++;
    for (const rule of new Set(found.map((v) => v.rule))) rules[rule] = (rules[rule] ?? 0) + 1;
  }
  return { fingerprint: hash.digest('hex').slice(0, 16), valid, rules };
}
