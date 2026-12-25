import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../core/config/config.schema';
import { kitProblem, oneDepot } from '../testing/routing-kit';
import { TsPlanWorkerStarter } from '../testing/ts-plan-worker-starter';
import type { PlanJob } from './plan-engine';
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
    const outcome = await newSolver().solve(problem);
    expect(outcome.kind === 'plan' && outcome.result.routes).toHaveLength(1);
    expect(start.mock.calls[0]![0]).toEqual({
      problem,
      seed: 7,
      maxEvals: 5_000,
      timeLimitMs: TIME_LIMIT_MS,
    } satisfies PlanJob);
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

  it('no answer: an endless loop is stopped after the time limit and the grace time', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const solver = newSolver();
    starter.next = 'stuck';
    const online = new Promise<void>((r) => (starter.onStart = r));
    let ended = false;
    const failed = solver.solve(problem).catch((e: Error) => {
      ended = true;
      return e.message;
    });
    await online;
    await vi.advanceTimersByTimeAsync(TIME_LIMIT_MS + ANSWER_GRACE_MS - 1);
    expect(ended).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await failed).toContain('gave no answer within 6000 ms');
  });

  it('shutdown: the running calculation is given up, and no new one starts', async () => {
    const solver = newSolver();
    starter.next = 'stuck';
    starter.onStart = () => solver.onModuleDestroy();
    await expect(solver.solve(problem)).rejects.toThrow('The API is stopping');
    await expect(solver.solve(problem)).rejects.toThrow('The API is stopping');
  });
});
