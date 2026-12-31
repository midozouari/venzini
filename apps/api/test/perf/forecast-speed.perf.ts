// P5-T4 speed of API-10 and API-19 against the SDD budgets (NFR-02: API-10 ≤ 200 ms for a stored
// forecast; a page ≤ 3 s). Local measurement, reported and not asserted (the totals < 3 s assertion is in
// test/api/forecast-totals.e2e-spec.ts). Run: pnpm --filter @venzini/api perf:forecast (needs pnpm db:up).
// Writes the example answers to VENZINI_PERF_OUT when it is set.
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { expect, it } from 'vitest';
import { type Role, useApiSuite } from '../support/api-suite';
import { quantile } from './routing-perf-kit';

const RUNS = 20;
const suite = useApiSuite();

async function get(path: string, role: Role = 'manager') {
  const cookie = await suite.loginAs(role);
  const started = performance.now();
  const res = await suite.http().get(path).set('Cookie', cookie);
  return { ms: performance.now() - started, status: res.status, body: res.body as unknown };
}

async function measure(label: string, path: string, role: Role = 'manager') {
  const first = await get(path, role);
  expect(first.status, label).toBe(200);
  const times: number[] = [];
  for (let i = 0; i < RUNS; i++) times.push((await get(path, role)).ms);
  const row = {
    label,
    first_ms: Math.round(first.ms),
    median_ms: Math.round(quantile(times, 0.5)),
    p95_ms: Math.round(quantile(times, 0.95)),
  };
  console.log(JSON.stringify(row));
  return row;
}

it('measures API-10 and API-19 and keeps the example answers', async () => {
  const rows = [
    await measure(
      'API-10 ST014 P95 (made, then stored)',
      '/api/v1/forecasts?station=ST014&fuel=P95',
    ),
    await measure('API-10 ST020 P95', '/api/v1/forecasts?station=ST020&fuel=P95'),
    await measure(
      'API-19 DIESEL warehouse (manager)',
      '/api/v1/forecasts/totals?level=warehouse&fuel=DIESEL',
    ),
    await measure(
      'API-19 P95 network (made, then stored)',
      '/api/v1/forecasts/totals?level=network&fuel=P95',
    ),
  ];
  const out = process.env.VENZINI_PERF_OUT;
  if (out) {
    const answers = {
      speed: rows,
      st014_p95: (await get('/api/v1/forecasts?station=ST014&fuel=P95')).body,
      st020_p95: (await get('/api/v1/forecasts?station=ST020&fuel=P95')).body,
      diesel_warehouse_manager: (
        await get('/api/v1/forecasts/totals?level=warehouse&fuel=DIESEL', 'manager')
      ).body,
      diesel_warehouse_dispatcher: (
        await get('/api/v1/forecasts/totals?level=warehouse&fuel=DIESEL', 'dispatcher')
      ).body,
    };
    writeFileSync(out, JSON.stringify(answers, null, 2));
  }
});
