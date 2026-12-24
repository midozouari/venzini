// P5-T4 speed of API-10 and API-19 against the SDD budgets (NFR-02: API-10 ≤ 200 ms for a stored
// forecast; a page ≤ 3 s). Local measurement, reported and not asserted (the totals < 3 s assertion is in
// test/api/forecast-totals.e2e-spec.ts). Run: pnpm --filter @venzini/api perf:forecast (needs pnpm db:up).
// Writes the example answers to VENZINI_PERF_OUT when it is set.
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { CSRF_HEADER, CSRF_VALUE } from '@venzini/contracts';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { seed } from '../../prisma/seed-core';
import { ACCOUNTS, DEMO_PASSWORD } from '../support/route-cases';
import { createTestApp, TestSchema } from '../support/test-app';

const RUNS = 20;
const schema = new TestSchema();
let app: NestExpressApplication;
const cookies: Record<string, string> = {};

beforeAll(async () => {
  await schema.create();
  await seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD });
  app = await createTestApp({ schema, testRoutes: false });
  for (const role of ['manager', 'dispatcher'] as const) {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(CSRF_HEADER, CSRF_VALUE)
      .send({ login: ACCOUNTS[role], password: DEMO_PASSWORD });
    cookies[role] = (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
  }
});

afterAll(async () => {
  await app?.close();
  await schema.drop();
});

async function get(path: string, role = 'manager') {
  const started = performance.now();
  const res = await request(app.getHttpServer()).get(path).set('Cookie', cookies[role]!);
  return { ms: performance.now() - started, status: res.status, body: res.body as unknown };
}

const quantile = (sorted: number[], q: number) =>
  sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]!;

async function measure(label: string, path: string, role = 'manager') {
  const first = await get(path, role);
  expect(first.status, label).toBe(200);
  const times: number[] = [];
  for (let i = 0; i < RUNS; i++) times.push((await get(path, role)).ms);
  times.sort((a, b) => a - b);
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
