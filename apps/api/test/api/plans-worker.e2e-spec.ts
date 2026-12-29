// P6-T6 the routing worker thread through HTTP, with the seeded PostgreSQL (SDD 5.10.2, 5.10.3; NFR-19,
// ERR-SYS-01): the time limit, a worker that crashes, never answers or cannot start, the health check
// during a calculation, and the shutdown. The api-suite checks after every test that no worker is left.
import type { NestExpressApplication } from '@nestjs/platform-express';
import { CSRF_HEADER, CSRF_VALUE, formatMessage, PlanView } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { FixedClock } from '../../src/testing/fixed-clock';
import { useApiSuite } from '../support/api-suite';
import { dayLockWaiters, holdDayLock, until } from '../support/day-lock';
import { DAY, planCalls } from '../support/plan-suite';
import { createTestApp, workersOf } from '../support/test-app';

const clock = new FixedClock('2026-11-02T07:00:00.000Z');
const logLines: string[] = [];
const suite = useApiSuite({
  clock,
  logLines,
  // The search is stopped at its first check of the clock; the construction always ends.
  routing: { seed: 42, maxEvals: 200_000, timeLimitMs: 1 },
});
const { post, get, generate, everyRow, anotherManager } = planCalls(suite);

const GENERAL_ERROR = {
  error: { code: 'ERR-SYS-01', message: formatMessage('ERR-SYS-01', {}, 'unexpected') },
};
/** ERR-PLAN-03 with a sentence of P8-T6: never a 500 for a plan that takes too long or is too large. */
const refusedPlan = (variant: 'too_slow' | 'too_large') => [
  422,
  { error: { code: 'ERR-PLAN-03', message: formatMessage('ERR-PLAN-03', {}, variant) } },
];
const linesFrom = (from: number) =>
  logLines.slice(from).map((l) => JSON.parse(l) as Record<string, unknown>);

describe('time limit (NFR-19)', () => {
  it('the best plan so far is stored, valid, with time_limited true', async () => {
    const from = logLines.length;
    const plan = await generate();
    expect(plan.plan.time_limited).toBe(true);
    expect(plan.routes.length).toBeGreaterThan(0);
    expect(PlanView.parse((await get(`/${plan.plan.plan_id}`)).body)).toEqual(plan);
    const { rows } = await suite.db.query('SELECT time_limited FROM plan WHERE plan_id = $1', [
      plan.plan.plan_id,
    ]);
    expect(rows).toEqual([{ time_limited: true }]);
    expect(linesFrom(from).find((l) => l.log === 'OBS-L5')).toMatchObject({
      validator: 'passed',
      time_limited: true,
    });
  });
});

describe('a worker that fails: logged, nothing stored, the next request works', () => {
  it.each([
    ['crash', 'the worker crashed'],
    ['exit', 'ended without an answer'],
    ['missing', 'no-such-worker'],
  ] as const)('%s', async (kind, cause) => {
    const rows = await everyRow();
    const from = logLines.length;
    workersOf(suite.app).next = kind;
    const res = await post(DAY);
    expect([res.status, res.body]).toEqual([500, GENERAL_ERROR]);
    expect(await everyRow()).toEqual(rows);
    const error = linesFrom(from).find((l) => l.code === 'ERR-SYS-01');
    expect(error).toMatchObject({ level: 'error' });
    expect(JSON.stringify(error!.err)).toContain(cause);
    await generate();
  });

  it('a very slow worker: the best plan found, stored', async () => {
    workersOf(suite.app).slowStartMs = 2_000;
    const plan = await generate();
    expect(plan.plan.time_limited).toBe(true);
    expect(plan.routes.length).toBeGreaterThan(0);
  });

  it('out of memory: its own error, nothing stored, and the API lives on', async () => {
    const rows = await everyRow();
    const from = logLines.length;
    workersOf(suite.app).next = 'memory';
    const res = await post(DAY);
    expect([res.status, res.body]).toEqual(refusedPlan('too_large'));
    expect((await suite.http().get('/api/v1/health')).status).toBe(200);
    expect(await everyRow()).toEqual(rows);
    const error = linesFrom(from).find((l) => l.code === 'ERR-PLAN-03');
    expect(JSON.stringify(error!.err)).toContain('ERR_WORKER_OUT_OF_MEMORY');
    await generate();
  });

  it('no answer: stopped after the limit; the health check answers all along', async () => {
    const rows = await everyRow();
    const from = logLines.length;
    const workers = workersOf(suite.app);
    workers.next = 'stuck';
    const online = new Promise<void>((r) => (workers.onStart = r));
    let ended = false;
    const pending = post(DAY).then((res) => {
      ended = true;
      return res;
    });
    await online;
    for (let i = 0; i < 5; i++) expect((await suite.http().get('/api/v1/health')).status).toBe(200);
    // Each answer came while the worker kept one processor busy: the main thread was free.
    expect(ended).toBe(false);
    const res = await pending;
    expect([res.status, res.body]).toEqual(refusedPlan('too_slow'));
    expect(await everyRow()).toEqual(rows);
    const error = linesFrom(from).find((l) => l.code === 'ERR-PLAN-03');
    expect(JSON.stringify(error!.err)).toContain('gave no answer within 5001 ms');
    await generate();
  });
});

describe('shutdown', () => {
  /** A second app on the same data, on a real port, closed by the test. */
  async function startApp() {
    const cookie = await suite.loginAs('manager');
    const app: NestExpressApplication = await createTestApp({ schema: suite.schema, clock });
    await app.listen(0);
    const url = `${await app.getUrl()}/api/v1/plans`;
    const send = async (as = cookie) => {
      const res = await fetch(url, {
        method: 'POST',
        headers: { cookie: as, [CSRF_HEADER]: CSRF_VALUE, 'content-type': 'application/json' },
        body: JSON.stringify({ delivery_day: DAY }),
      });
      return { status: res.status, body: (await res.json()) as unknown };
    };
    return { app, send, workers: workersOf(app) };
  }

  it('one plan calculated, one waiting: both get a clean answer, nothing is stored', async () => {
    const other = await anotherManager('second-manager'); // one user has one place in the queue
    const rows = await everyRow();
    const { app, send, workers } = await startApp();
    workers.next = 'stuck';
    const online = new Promise<void>((r) => (workers.onStart = r));
    const running = send();
    await online;
    const waiting = send(other.cookie);
    await new Promise((r) => setTimeout(r, 300)); // time for the second request to reach the queue
    await app.close();
    expect(await running).toEqual({ status: 500, body: GENERAL_ERROR });
    expect(await waiting).toEqual({ status: 500, body: GENERAL_ERROR });
    expect(workers.running.size).toBe(0);
    expect(await everyRow()).toEqual(rows);
  });

  it('a plan already being saved is saved before the database closes', async () => {
    const { app, send } = await startApp();
    const lock = await holdDayLock(suite.schema.ownerUrl, DAY);
    const saving = send();
    let closing: Promise<void> | undefined;
    try {
      await until(
        async () => (await dayLockWaiters(suite.db, DAY, suite.schema.name)) === 1,
        'the write to wait for the day lock',
      );
      closing = app.close();
      await new Promise((r) => setTimeout(r, 100));
    } finally {
      await lock.release();
    }
    const saved = await saving;
    await closing;
    expect(saved.status).toBe(201);
    expect((await get(`?day=${DAY}`)).body).toEqual(saved.body);
  });
});
