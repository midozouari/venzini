import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../core/config/config.schema';
import { kitProblem, oneDepot } from '../testing/routing-kit';
import { TsPlanWorkerStarter } from '../testing/ts-plan-worker-starter';
import { steadyNow } from './plan-engine';
import { ANSWER_GRACE_MS, PlanSolver } from './plan-solver';

const TIME_LIMIT_MS = 1_000;
const problem = kitProblem(
  oneDepot([{ id: 'S1', x: 10, y: 0, fuels: [{ fuel: 'P95', litres: 1000 }] }]),
);
const starter = new TsPlanWorkerStarter();
const newSolver = () =>
  new PlanSolver(starter, {
    routing: { seed: 7, maxEvals: 5_000, timeLimitMs: TIME_LIMIT_MS },
  } as AppConfig);

afterEach(() => {
  vi.useRealTimers();
  expect(starter.running.size, 'no worker left running').toBe(0);
});

// P6-T6. Each case starts a real worker thread; the first one compiles the engine (about 1 s).
describe('PlanSolver (SDD 5.10.2)', { timeout: 30_000 }, () => {
  it('gives the settings to the worker, answers its plan and stops it', async () => {
    const start = vi.spyOn(starter, 'start');
    const asked = steadyNow();
    const outcome = await newSolver().solve(problem);
    expect(outcome.kind === 'plan' && outcome.result.routes).toHaveLength(1);
    const { stopAt, ...job } = start.mock.calls[0]![0];
    expect(job).toEqual({ problem, seed: 7, maxEvals: 5_000 });
    expect(stopAt - asked).toBeGreaterThanOrEqual(TIME_LIMIT_MS);
    expect(stopAt - asked).toBeLessThan(TIME_LIMIT_MS + 500);
    start.mockRestore();
  });

  it.each([
    ['crash', 'the worker crashed'],
    ['exit', 'ended without an answer (code 3)'],
    ['missing', 'no-such-worker'],
  ] as const)('%s: the plan fails with the cause, and the next one works', async (kind, cause) => {
    const solver = newSolver();
    starter.next = kind;
    await expect(solver.solve(problem)).rejects.toThrow(cause);
    expect((await solver.solve(problem)).kind).toBe('plan');
  });

  it('a very slow worker still gives the best plan found: the start of the thread counts in the limit', async () => {
    const solver = newSolver();
    starter.slowStartMs = TIME_LIMIT_MS + 500; // the limit is over before the engine is loaded
    const outcome = await solver.solve(problem);
    expect(outcome.kind === 'plan' && outcome.result.routes).toHaveLength(1);
  });

  it('out of memory: only the worker ends, the plan has its own error, and the next one works', async () => {
    const solver = newSolver();
    starter.next = 'memory';
    await expect(solver.solve(problem)).rejects.toMatchObject({
      code: 'ERR-PLAN-03',
      text: 'This plan is too large to calculate. Nothing was changed.',
      cause: { code: 'ERR_WORKER_OUT_OF_MEMORY' },
    });
    expect((await solver.solve(problem)).kind).toBe('plan');
  });

  it('no answer: an endless loop is stopped after the time limit and the grace time', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const solver = newSolver();
    starter.next = 'stuck';
    const online = new Promise<void>((r) => (starter.onStart = r));
    let ended = false;
    const failed = solver.solve(problem).catch((e: unknown) => {
      ended = true;
      return e;
    });
    await online;
    await vi.advanceTimersByTimeAsync(TIME_LIMIT_MS + ANSWER_GRACE_MS - 1);
    expect(ended).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await failed).toMatchObject({
      code: 'ERR-PLAN-03',
      text: 'The plan could not be calculated in time. Nothing was changed. Please try again in a moment.',
      cause: { message: 'The routing worker gave no answer within 6000 ms' },
    });
  });

  it('shutdown: the running calculation is given up, and no new one starts', async () => {
    const solver = newSolver();
    starter.next = 'stuck';
    starter.onStart = () => solver.onModuleDestroy();
    await expect(solver.solve(problem)).rejects.toThrow('The API is stopping');
    await expect(solver.solve(problem)).rejects.toThrow('The API is stopping');
  });
});
