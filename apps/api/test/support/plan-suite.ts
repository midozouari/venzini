// P6-T5: what the plan API tests share. The real engine runs, on the main thread,
// behind a PlanSolver a test can watch (the worker thread has its own file, plans-worker.e2e-spec.ts): do
// something while the calculation is running, change its result, and see the problem and result it had.
import { isDeepStrictEqual } from 'node:util';
import { afterAll, beforeAll, expect } from 'vitest';
import type {
  PlanOutcome,
  RoutingProblem,
  RoutingResult,
} from '../../src/routing/engine/routing-types';
import { createPlanner } from '../../src/routing/plan-engine';
import { PlanSolver } from '../../src/routing/plan-solver';
import { FixedClock } from '../../src/testing/fixed-clock';
import { useApiSuite } from './api-suite';
import { planCalls } from './plan-calls';

export { DAY, planCalls } from './plan-calls';

const engine = createPlanner();

export class WatchedSolver {
  /** Runs once, while the next calculation is running. */
  during: (() => Promise<unknown>) | null = null;
  /** Changes the result of the next calculation only. */
  change: ((result: RoutingResult) => RoutingResult) | null = null;
  problem!: RoutingProblem;
  result!: RoutingResult;
  private last: { problem: RoutingProblem; outcome: PlanOutcome } | null = null;

  /** `reuse`: the same problem is solved once, for the files where a plan is only the starting point. */
  constructor(private readonly reuse: boolean) {}

  private outcomeOf(problem: RoutingProblem): PlanOutcome {
    if (!this.reuse || !isDeepStrictEqual(problem, this.last?.problem))
      this.last = { problem, outcome: engine.solve(problem) };
    return this.last!.outcome;
  }

  async solve(problem: RoutingProblem): Promise<PlanOutcome> {
    const { during, change } = this;
    this.during = null;
    this.change = null;
    await during?.();
    const outcome = this.outcomeOf(problem);
    if (outcome.kind !== 'plan') return outcome;
    this.problem = problem;
    this.result = change ? change(outcome.result) : outcome.result;
    return { kind: 'plan', result: this.result };
  }
}

/** `audit`: after the file, no decided delivery of the whole database is without its log entry (FR-71). */
export function usePlanSuite({
  reuse = false,
  audit = false,
  ...options
}: { logLines?: string[]; reuse?: boolean; audit?: boolean } = {}) {
  const solver = new WatchedSolver(reuse);
  const suite = useApiSuite({
    clock: new FixedClock('2026-11-02T07:00:00.000Z'),
    configure: (b) => b.overrideProvider(PlanSolver).useValue(solver),
    ...options,
  });
  const calls = planCalls(suite);
  if (audit) {
    // The deliveries of the sample history have only some entries.
    let seeded: string[];
    beforeAll(async () => {
      seeded = await calls.decidedWithoutEntry();
    });
    afterAll(async () => expect(await calls.decidedWithoutEntry()).toEqual(seeded));
  }
  return { suite, solver, ...calls };
}
