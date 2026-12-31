// P5-T6 speed of API-09 against the SDD budget (NFR-20: network 400 ms). Local measurement, reported and
// not asserted. The first call makes and stores every forecast of the seed (fc-auto-1.0.0); the repeated
// calls reuse the stored rows. Run: pnpm --filter @venzini/api perf:network (needs pnpm db:up).
import { performance } from 'node:perf_hooks';
import { expect, it } from 'vitest';
import { useApiSuite } from '../support/api-suite';
import { quantile } from './routing-perf-kit';

const RUNS = 20;
const BUDGET_MS = 400;
const suite = useApiSuite();

async function get(path: string) {
  const cookie = await suite.loginAs('manager');
  const started = performance.now();
  const res = await suite.http().get(path).set('Cookie', cookie);
  return { ms: performance.now() - started, status: res.status };
}

it('measures API-09: the first call, then repeated calls', async () => {
  for (const [label, path] of [
    ['API-09 default day (first call makes the forecasts)', '/api/v1/network'],
    ['API-09 day without resources', '/api/v1/network?day=2026-11-10'],
  ] as const) {
    const first = await get(path);
    expect(first.status, label).toBe(200);
    const times: number[] = [];
    for (let i = 0; i < RUNS; i++) times.push((await get(path)).ms);
    console.log(
      JSON.stringify({
        label,
        budget_ms: BUDGET_MS,
        first_ms: Math.round(first.ms),
        median_ms: Math.round(quantile(times, 0.5)),
        p95_ms: Math.round(quantile(times, 0.95)),
        max_ms: Math.round(Math.max(...times)),
      }),
    );
  }
});
