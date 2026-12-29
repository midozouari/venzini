// P6-T7 speed of the plans with the compiled worker thread (dist, as in production). Local measurement,
// reported and not asserted:
// - NFR-19: 20 generations through API-11, each within 10 s;
// - NFR-02: 50 reads of the plan through API-P2, the API's part within 300 ms;
// - NFR-24: 20 plans of 100 stations through the worker, within 30 s (time limit 25 s);
// - the health check while such a plan is calculated, in the worker and on the main thread.
// Run: pnpm --filter @venzini/api perf:plans (needs pnpm db:up).
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { Worker } from 'node:worker_threads';
import { expect, it } from 'vitest';
import type { AppConfig } from '../../src/core/config/config.schema';
import { HardRulePlanValidator } from '../../src/routing/engine/validator/plan-validator';
import { createPlanner, type PlanJob } from '../../src/routing/plan-engine';
import { PlanSolver } from '../../src/routing/plan-solver';
import { PlanWorkerStarter } from '../../src/routing/plan-worker-starter';
import { FixedClock } from '../../src/testing/fixed-clock';
import { useApiSuite } from '../support/api-suite';
import { DAY, planCalls } from '../support/plan-suite';
import { resetRateLimits, workersOf } from '../support/test-app';
import { nfr24, quantile } from './routing-perf-kit';

const COMPILED = resolve(__dirname, '../../dist/routing/plan-worker.js');

class CompiledWorkerStarter extends PlanWorkerStarter {
  override start(job: PlanJob): Worker {
    return new Worker(COMPILED, { workerData: job, env: {} });
  }
}

const suite = useApiSuite({ clock: new FixedClock('2026-11-02T07:00:00.000Z') });
const { generate, get } = planCalls(suite);
const solver = new PlanSolver(new CompiledWorkerStarter(), {
  routing: { seed: 42, maxEvals: 200_000, timeLimitMs: 25_000 },
} as AppConfig);

async function timed<T>(work: () => Promise<T>): Promise<{ ms: number; value: T }> {
  const started = performance.now();
  const value = await work();
  return { ms: performance.now() - started, value };
}

const report = (label: string, target_ms: number | null, ms: number[], extra: object = {}) => {
  console.log(
    JSON.stringify({
      label,
      target_ms,
      runs: ms.length,
      median_ms: Math.round(quantile(ms, 0.5)),
      p95_ms: Math.round(quantile(ms, 0.95)),
      max_ms: Math.round(Math.max(...ms)),
      ...extra,
    }),
  );
  if (target_ms !== null) expect(quantile(ms, 0.95), label).toBeLessThanOrEqual(target_ms);
};

const health = () => {
  resetRateLimits(suite.app);
  return timed(async () => (await suite.http().get('/api/v1/health')).status);
};

it('NFR-19: 20 generations, NFR-02: 50 reads', async () => {
  expect(existsSync(COMPILED), 'run pnpm build first').toBe(true);
  // The app starts the compiled worker too: its test starter only delegates to it here.
  const compiled = new CompiledWorkerStarter();
  workersOf(suite.app).start = (job) => compiled.start(job);

  const made: number[] = [];
  for (let i = 0; i < 20; i++) {
    resetRateLimits(suite.app); // 6 per minute otherwise
    made.push((await timed(() => generate())).ms);
  }
  report('NFR-19 API-11, SC-01, the first one included', 10_000, made);

  const read: number[] = [];
  for (let i = 0; i < 50; i++) {
    const { ms, value } = await timed(() => get(`?day=${DAY}`));
    expect(value.status).toBe(200);
    read.push(ms);
  }
  report('NFR-02 API-P2, SC-01', 300, read);
});

it('NFR-24: 100 stations through the worker', async () => {
  const runs: number[] = [];
  let limited = 0;
  for (let i = 0; i < 20; i++) {
    const problem = nfr24(i);
    const { ms, value } = await timed(() => solver.solve(problem));
    if (value.kind !== 'plan') throw new Error('expected a plan');
    expect(new HardRulePlanValidator().check(problem, value.result)).toEqual([]);
    if (value.result.stats.timeLimited) limited++;
    runs.push(ms);
  }
  report('NFR-24 100 stations, worker start included', 30_000, runs, { time_limited: limited });
});

it('the health check during a long plan, with and without the worker', async () => {
  const idle: number[] = [];
  for (let i = 0; i < 20; i++) idle.push((await health()).ms);
  report('health, nothing calculated', null, idle);

  const during: number[] = [];
  for (let i = 0; i < 5; i++) {
    let running = true;
    const plan = solver.solve(nfr24(i)).finally(() => (running = false));
    while (running) {
      const { ms, value } = await health();
      expect(value).toBe(200);
      if (running) during.push(ms);
    }
    await plan;
  }
  report('health, a 100-station plan in the worker', null, during);

  const blocked: number[] = [];
  const planner = createPlanner();
  for (let i = 0; i < 5; i++) {
    const answer = health();
    planner.solve(nfr24(i)); // on the main thread: nothing else can run
    blocked.push((await answer).ms);
  }
  report('health, the same plans on the main thread', null, blocked);
});
