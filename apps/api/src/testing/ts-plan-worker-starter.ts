import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker, type WorkerOptions } from 'node:worker_threads';
import type { PlanJob } from '../routing/plan-engine';
import { PlanWorkerStarter } from '../routing/plan-worker-starter';

const MISSING_FILE = 'no-such-worker.js';

/** Bodies of workers that fail in one way each, for the next start only. */
export const BAD_WORKERS = {
  crash: `throw new Error('test: the worker crashed')`,
  exit: `process.exit(3)`,
  stuck: `for (;;);`,
} as const;

/**
 * The routing worker in tests: the same entry file, run from its TypeScript source with tsx (the API runs
 * the compiled one). Knows which workers are still running.
 */
export class TsPlanWorkerStarter extends PlanWorkerStarter {
  readonly running = new Set<Worker>();
  /** What the next start does instead; 'missing' cannot start at all. */
  next: keyof typeof BAD_WORKERS | 'missing' | null = null;
  /** Runs once, when the next worker has started. */
  onStart: (() => void) | null = null;

  override start(job: PlanJob): Worker {
    const { next, onStart } = this;
    this.next = null;
    this.onStart = null;
    const worker = this.create(next, { workerData: job, env: {} });
    this.running.add(worker);
    worker.on('exit', () => this.running.delete(worker));
    if (onStart) worker.on('online', onStart);
    return worker;
  }

  private create(kind: typeof this.next, options: WorkerOptions): Worker {
    if (kind === 'missing') return new Worker(join(__dirname, MISSING_FILE), options);
    if (kind) return new Worker(BAD_WORKERS[kind], { ...options, eval: true });
    const tsx = createRequire(__filename).resolve('tsx/cjs');
    return new Worker(join(__dirname, '../routing/plan-worker.ts'), {
      ...options,
      // tsx keeps its cache in the temporary folder, which Windows finds through TEMP.
      env: { TEMP: tmpdir() },
      execArgv: ['--require', tsx],
    });
  }
}
