import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { Injectable } from '@nestjs/common';
import type { PlanJob } from './plan-engine';

/** Starts the routing worker thread. Its own class so that tests can run the TypeScript entry file. */
@Injectable()
export class PlanWorkerStarter {
  start(job: PlanJob): Worker {
    // An empty environment: the calculation needs no setting, and never the passwords held there.
    return new Worker(join(__dirname, 'plan-worker.js'), { workerData: job, env: {} });
  }
}
