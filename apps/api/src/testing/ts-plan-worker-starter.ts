import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker, type WorkerOptions } from 'node:worker_threads';
import type { PlanJob } from '../routing/plan-engine';
import { PlanWorkerStarter, WORKER_LIMITS } from '../routing/plan-worker-starter';

const MISSING_FILE = 'no-such-worker.js';

/** Bodies of workers that fail in one way each, for the next start only. */
export const BAD_WORKERS = {
  crash: `throw new Error('test: the worker crashed')`,
  exit: `process.exit(3)`,
  stuck: `for (;;);`,
  memory: `const all = []; for (;;) all.push(new Array(10_000).fill(all.length));`,
} as const;

/**
 * The routing worker in tests: the same entry file, run from its TypeScript source with tsx (the API runs
 * the compiled one). Knows which workers are still running.
 */
export class TsPlanWorkerStarter extends PlanWorkerStarter {
  readonly running = new Set<Worker>();
  /** What the next start does instead; 'missing' cannot start at all. */
  next: keyof typeof BAD_WORKERS | 'missing' | null = null;
  /** How long the next worker stands still before it loads the engine, as on a very slow computer. */
  slowStartMs = 0;
  /** Runs once, when the next worker has started. */
  onStart: (() => void) | null = null;

  override start(job: PlanJob): Worker {
    const { next, onStart, slowStartMs } = this;
    this.next = null;
    this.slowStartMs = 0;
    this.onStart = null;
    const worker = this.create(
      next,
      { workerData: job, env: {}, resourceLimits: WORKER_LIMITS },
      slowStartMs,
    );
    this.running.add(worker);
    worker.on('exit', () => this.running.delete(worker));
    if (onStart) worker.on('online', onStart);
    return worker;
  }

  private create(kind: typeof this.next, options: WorkerOptions, slowMs: number): Worker {
    if (kind === 'missing') return new Worker(join(__dirname, MISSING_FILE), options);
    if (kind) return new Worker(BAD_WORKERS[kind], { ...options, eval: true });
    const tsx = createRequire(__filename).resolve('tsx/cjs');
    const entry = join(__dirname, '../routing/plan-worker.ts');
    const wait = `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${slowMs});`;
    return new Worker(slowMs > 0 ? `${wait} require(${JSON.stringify(entry)});` : entry, {
      ...options,
      eval: slowMs > 0,
      // tsx keeps its cache in the temporary folder, which Windows finds through TEMP.
      env: { TEMP: tmpdir() },
      execArgv: ['--require', tsx],
    });
  }
}
