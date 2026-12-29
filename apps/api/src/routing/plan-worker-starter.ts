import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { Injectable } from '@nestjs/common';
import type { PlanJob } from './plan-engine';

/**
 * The most heap a calculation may use (SEC-P6-04). Beyond it only the worker ends, with ERR_WORKER_OUT_OF_MEMORY; the
 * API keeps the rest of its 512 MB (SDD 5.10). Measured with `perf:memory`: see docs/performance-report.md.
 */
export const WORKER_LIMITS = { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16 } as const;

/** Starts the routing worker thread. Its own class so that tests can run the TypeScript entry file. */
@Injectable()
export class PlanWorkerStarter {
  start(job: PlanJob): Worker {
    // An empty environment: the calculation needs no setting, and never the passwords held there.
    return new Worker(join(__dirname, 'plan-worker.js'), {
      workerData: job,
      env: {},
      resourceLimits: WORKER_LIMITS,
    });
  }
}
