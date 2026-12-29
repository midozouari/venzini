// P8-T6 the memory of the routing worker (SEC-P6-04): how many plans of 100 and 300 stations end under each heap
// limit, with the compiled worker thread. Local measurement behind WORKER_LIMITS (plan-worker-starter.ts).
// Run: pnpm --filter @venzini/api perf:memory
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { it } from 'vitest';
import type { PlanJob } from '../../src/routing/plan-engine';
import { nfr24 } from './routing-perf-kit';

const COMPILED = resolve(__dirname, '../../dist/routing/plan-worker.js');
const RUNS = 3;

/** The most heap seen in MB, or null when the worker ran out of memory. */
function heapOf(i: number, stations: number, limitMb: number | null): Promise<number | null> {
  const stopAt = performance.timeOrigin + performance.now() + 25_000;
  const job: PlanJob = { problem: nfr24(i, stations), seed: 42, maxEvals: 200_000, stopAt };
  const worker = new Worker(COMPILED, {
    workerData: job,
    env: {},
    resourceLimits:
      limitMb === null ? {} : { maxOldGenerationSizeMb: limitMb, maxYoungGenerationSizeMb: 16 },
  });
  let most = 0;
  const watch = setInterval(() => {
    void worker.getHeapStatistics().then(
      (heap) => (most = Math.max(most, heap.used_heap_size / 2 ** 20)),
      () => undefined,
    );
  }, 20);
  return new Promise<number | null>((done, fail) => {
    worker.on('message', () => done(Math.round(most)));
    worker.on('error', (error: NodeJS.ErrnoException) =>
      error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? done(null) : fail(error),
    );
  }).finally(async () => {
    clearInterval(watch);
    await worker.terminate();
  });
}

it('measures the plans that end under each limit', async () => {
  for (const stations of [100, 300])
    for (const limitMb of [null, 8, 16, 24, 32, 64, 128]) {
      const heaps: (number | null)[] = [];
      for (let i = 0; i < RUNS; i++) heaps.push(await heapOf(i, stations, limitMb));
      const ended = heaps.filter((h) => h !== null);
      console.log(
        JSON.stringify({
          stations,
          limitMb,
          ended: `${ended.length}/${RUNS}`,
          most_heap_mb: Math.max(0, ...ended),
        }),
      );
    }
}, 600_000);
