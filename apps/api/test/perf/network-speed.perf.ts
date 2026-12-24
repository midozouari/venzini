// P5-T6 speed of API-09 against the SDD budget (NFR-20: network 400 ms). Local measurement, reported and
// not asserted. The first call makes and stores every forecast of the seed (fc-stat-1.0.0); the repeated
// calls reuse the stored rows. Run: pnpm --filter @venzini/api perf:network (needs pnpm db:up).
import { performance } from 'node:perf_hooks';
import { CSRF_HEADER, CSRF_VALUE } from '@venzini/contracts';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { seed } from '../../prisma/seed-core';
import { ACCOUNTS, DEMO_PASSWORD } from '../support/route-cases';
import { createTestApp, TestSchema } from '../support/test-app';

const RUNS = 20;
const BUDGET_MS = 400;
const schema = new TestSchema();
let app: NestExpressApplication;
let cookie = '';

beforeAll(async () => {
  await schema.create();
  await seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD });
  app = await createTestApp({ schema, testRoutes: false });
  const res = await request(app.getHttpServer())
    .post('/api/v1/auth/login')
    .set(CSRF_HEADER, CSRF_VALUE)
    .send({ login: ACCOUNTS.manager, password: DEMO_PASSWORD });
  cookie = (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
});

afterAll(async () => {
  await app?.close();
  await schema.drop();
});

async function get(path: string) {
  const started = performance.now();
  const res = await request(app.getHttpServer()).get(path).set('Cookie', cookie);
  return { ms: performance.now() - started, status: res.status };
}

const quantile = (sorted: number[], q: number) =>
  sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]!;

it('measures API-09: the first call, then repeated calls', async () => {
  for (const [label, path] of [
    ['API-09 default day (first call makes the forecasts)', '/api/v1/network'],
    ['API-09 day without resources', '/api/v1/network?day=2026-11-10'],
  ] as const) {
    const first = await get(path);
    expect(first.status, label).toBe(200);
    const times: number[] = [];
    for (let i = 0; i < RUNS; i++) times.push((await get(path)).ms);
    times.sort((a, b) => a - b);
    console.log(
      JSON.stringify({
        label,
        budget_ms: BUDGET_MS,
        first_ms: Math.round(first.ms),
        median_ms: Math.round(quantile(times, 0.5)),
        p95_ms: Math.round(quantile(times, 0.95)),
        max_ms: Math.round(times.at(-1)!),
      }),
    );
  }
});
