// P6-T5 plan generation under concurrency and failures (SDD 5.10.2, 5.10.3; NFR-26, TC-REL-02, ERR-SYS-02,
// NFR-25), through HTTP and the seeded PostgreSQL. The WatchedSolver runs a step on a second connection while
// the calculation is running, so each race is forced, never left to luck.
import { CSRF_HEADER, CSRF_VALUE, formatMessage, PlanView } from '@venzini/contracts';
import { describe, expect, it, vi } from 'vitest';
import { PlanQueue } from '../../src/routing/plan-queue';
import { DEMO_PASSWORD } from '../support/route-cases';
import { dayLockWaiters, holdDayLock, until } from '../support/day-lock';
import { DAY, usePlanSuite } from '../support/plan-suite';

const logLines: string[] = [];
const {
  suite,
  solver,
  generate,
  post,
  get,
  copyResources,
  saveResources,
  decide,
  everyRow,
  anotherManager,
} = usePlanSuite({ logLines });

interface Line {
  level: string;
  log?: string;
  [field: string]: unknown;
}
const lines = (from: number) => logLines.slice(from).map((l) => JSON.parse(l) as Line);

describe('while the engine calculates', () => {
  it('no transaction of the API is open and the day lock is free', async () => {
    let open: unknown[] = ['not asked'];
    let locks: unknown[] = ['not asked'];
    solver.during = async () => {
      open = (
        await suite.db.query(
          `SELECT state, query FROM pg_stat_activity
            WHERE application_name = $1 AND pid <> pg_backend_pid() AND xact_start IS NOT NULL`,
          [suite.schema.name],
        )
      ).rows;
      locks = (
        await suite.db.query(
          `SELECT l.pid FROM pg_locks l JOIN pg_stat_activity a USING (pid)
            WHERE l.locktype = 'advisory' AND a.application_name = $1`,
          [suite.schema.name],
        )
      ).rows;
    };
    await generate();
    expect(open).toEqual([]);
    expect(locks).toEqual([]);
  });

  it('the day lock is taken to write: a generation waits for the holder, then ends', async () => {
    const lock = await holdDayLock(suite.schema.ownerUrl, DAY);
    const pending = post(DAY).then((r) => r.status);
    try {
      await until(
        async () => (await dayLockWaiters(suite.db, DAY, suite.schema.name)) === 1,
        'the write to wait for the day lock',
      );
    } finally {
      await lock.release();
    }
    expect(await pending).toBe(201);
  });

  it('resources saved meanwhile: 201 on its own version, with resources_changed', async () => {
    const day = '2026-11-04';
    await copyResources(day);
    solver.during = () =>
      saveResources(day, { tankers: [{ tanker_id: 'T-01', available: false }] });
    const plan = await generate(day);
    expect(plan.plan.resources_changed).toBe(true);
    expect(plan.routes.map((r) => r.tanker_id)).toContain('T-01');
  });

  it.each([
    ['2026-11-05', 'decided', formatMessage('ERR-VAL-04', { day: '05 Nov 2026' })],
    [
      '2026-11-06',
      'partly_decided',
      formatMessage('ERR-VAL-04', { day: '06 Nov 2026' }, 'partly_decided'),
    ],
  ] as const)('the day %s becomes %s: 409, nothing stored', async (day, status, message) => {
    await copyResources(day);
    await generate(day);
    let rows: unknown;
    solver.during = async () => {
      await decide(day, status);
      rows = await everyRow();
    };
    const res = await post(day);
    expect([res.status, res.body.error]).toEqual([409, { code: 'ERR-VAL-04', message }]);
    expect(await everyRow()).toEqual(rows);
  });

  it('the current plan is edited or replaced meanwhile: 409 ERR-API-03, the edit is kept', async () => {
    const { plan } = await generate();
    for (const change of [
      `UPDATE plan SET version = version + 1, status = 'edited' WHERE plan_id = $1`,
      `UPDATE plan SET is_current = false WHERE plan_id = $1`,
    ]) {
      let rows: unknown;
      solver.during = async () => {
        await suite.db.query(change, [plan.plan_id]);
        rows = await everyRow();
      };
      const res = await post(DAY);
      expect([res.status, res.body.error.code]).toEqual([409, 'ERR-API-03']);
      expect(await everyRow()).toEqual(rows);
    }
  });
});

describe('while the engine calculates, the cases of QA-P6-05', () => {
  it('another plan of version 1 becomes the current one: 409 ERR-API-03, that plan stays', async () => {
    const { plan } = await generate();
    let rows: unknown;
    solver.during = async () => {
      await suite.db.query('UPDATE plan SET is_current = false WHERE plan_id = $1', [plan.plan_id]);
      // Same day and same version as the plan that was read: only its ID tells them apart.
      const { rows: made } = await suite.db.query<{ version: number }>(
        `INSERT INTO plan SELECT (jsonb_populate_record(p, jsonb_build_object(
             'plan_id', next_plan_id(), 'is_current', true))).*
           FROM plan p WHERE plan_id = $1 RETURNING version`,
        [plan.plan_id],
      );
      expect(made).toEqual([{ version: plan.version }]);
      rows = await everyRow();
    };
    const res = await post(DAY);
    expect([res.status, res.body.error.code]).toEqual([409, 'ERR-API-03']);
    expect(await everyRow()).toEqual(rows);
  });

  it('only the resources are locked: 409 ERR-VAL-04, nothing stored', async () => {
    const day = '2026-11-07';
    await copyResources(day);
    await generate(day);
    let rows: unknown;
    solver.during = async () => {
      await suite.db.query('UPDATE resource_version SET locked = true WHERE delivery_day = $1', [
        day,
      ]);
      rows = await everyRow();
    };
    const res = await post(day);
    expect([res.status, res.body.error]).toEqual([
      409,
      { code: 'ERR-VAL-04', message: formatMessage('ERR-VAL-04', { day: '07 Nov 2026' }) },
    ]);
    expect(await everyRow()).toEqual(rows);
  });
});

describe('the queue', () => {
  it('two managers at the same moment: one after the other, both 201, one current plan', async () => {
    // The same user twice is refused (P7 Build 3): plan-queue.
    const other = await anotherManager('second-manager');
    let second: Promise<number> | undefined;
    let started = 0;
    const count = () => {
      started++;
      return Promise.resolve();
    };
    const queued = vi.spyOn(suite.app.get(PlanQueue), 'run');
    solver.during = async () => {
      solver.during = count; // before the second request, so its start is always seen
      second = post(DAY, other).then((r) => r.status);
      await until(() => Promise.resolve(queued.mock.calls.length === 2), 'the second to be queued');
      await new Promise((r) => setTimeout(r, 500)); // time enough to start, if it did not wait
      expect(started).toBe(0);
    };
    await generate();
    expect(await second).toBe(201);
    queued.mockRestore();
    expect(started).toBe(1);
    const { rows } = await suite.db.query(
      'SELECT count(*)::int AS n FROM plan WHERE delivery_day = $1 AND is_current',
      [DAY],
    );
    expect(rows).toEqual([{ n: 1 }]);
  });

  it('a crash is 500 ERR-SYS-01 with the general text, and the next request runs', async () => {
    solver.during = () => Promise.reject(new Error('engine crashed'));
    const res = await post(DAY);
    expect([res.status, res.body.error]).toEqual([
      500,
      { code: 'ERR-SYS-01', message: formatMessage('ERR-SYS-01', {}, 'unexpected') },
    ]);
    await generate();
  });

  it('a client that disconnects does not break it: its plan is stored and the next one runs', async () => {
    const cookie = await suite.loginAs('manager');
    // A real socket, closed while the calculation is running.
    await suite.app.listen(0);
    const abort = new AbortController();
    const calculating = new Promise<void>((resolve) => {
      solver.during = async () => {
        abort.abort();
        await new Promise((r) => setTimeout(r, 100));
        resolve();
      };
    });
    const before = (await get(`?day=${DAY}`)).body as PlanView;
    await expect(
      fetch(`${await suite.app.getUrl()}/api/v1/plans`, {
        method: 'POST',
        signal: abort.signal,
        headers: { cookie, [CSRF_HEADER]: CSRF_VALUE, 'content-type': 'application/json' },
        body: JSON.stringify({ delivery_day: DAY }),
      }),
    ).rejects.toThrow();
    await calculating;
    // Its user has to wait for it to end (P7 Build 3); another one waits in the queue.
    const res = await post(DAY, await anotherManager('third-manager'));
    expect(res.status).toBe(201);
    const next = res.body as PlanView;
    const { rows } = await suite.db.query<{ plan_id: string }>(
      'SELECT plan_id FROM plan WHERE delivery_day = $1 AND plan_id > $2 ORDER BY plan_id',
      [DAY, before.plan.plan_id],
    );
    expect(rows).toHaveLength(2);
    expect(rows[1]!.plan_id).toBe(next.plan.plan_id);
  });
});

describe('a plan is stored whole or not at all', () => {
  it('a failure in the middle of the write leaves the old plan current (TC-REL-02)', async () => {
    await generate();
    const rows = await everyRow();
    await suite.db.query(
      'ALTER TABLE stop_quantity ADD CONSTRAINT test_refuses_all CHECK (final_l < 0) NOT VALID',
    );
    try {
      expect((await post(DAY)).status).toBe(500);
    } finally {
      await suite.db.query('ALTER TABLE stop_quantity DROP CONSTRAINT test_refuses_all');
    }
    expect(await everyRow()).toEqual(rows);
  });

  it('a plan that breaks a hard rule is ERR-SYS-02: not stored, logged as fatal', async () => {
    const rows = await everyRow();
    const from = logLines.length;
    solver.change = (r) => ({
      ...r,
      routes: r.routes.map((x, i) => (i === 0 ? { ...x, litres: x.litres + 50_000 } : x)),
    });
    const res = await post(DAY);
    // The client gets the code and its text only, never the broken rule.
    expect([res.status, res.body]).toEqual([
      500,
      { error: { code: 'ERR-SYS-02', message: formatMessage('ERR-SYS-02') } },
    ]);
    expect(await everyRow()).toEqual(rows);
    const written = lines(from);
    const planning = written.filter((l) => l.log === 'OBS-L5');
    expect(planning).toHaveLength(1);
    expect(planning[0]).toMatchObject({ level: 'fatal', validator: 'failed', plan_id: null });
    expect((planning[0]!.violations as unknown[]).length).toBeGreaterThan(0);
    expect(written.find((l) => l.code === 'ERR-SYS-02')).toMatchObject({ level: 'fatal' });
    await generate();
  });
});

describe('logs (OBS-L5, NFR-25)', () => {
  it('one planning line per plan, with the correlation ID of its request', async () => {
    const from = logLines.length;
    const plan = await generate();
    const planning = lines(from).filter((l) => l.log === 'OBS-L5');
    expect(planning).toEqual([
      expect.objectContaining({
        level: 'info',
        context: 'Planning',
        plan_id: plan.plan.plan_id,
        delivery_day: DAY,
        resource_version_id: plan.plan.resource_version_id,
        data_version: expect.stringMatching(/^dv-/) as string,
        runtime_ms: expect.any(Number) as number,
        routes: plan.routes.length,
        unserved_count: plan.unserved.length,
        validator: 'passed',
        time_limited: false,
        correlation_id: expect.any(String) as string,
      }),
    ]);
  });

  it('no line of this file holds a password, a token or a request body', async () => {
    const cookie = await suite.loginAs('manager');
    const token = cookie.slice(cookie.indexOf('=') + 1);
    const res = await suite
      .http()
      .post('/api/v1/plans')
      .set(CSRF_HEADER, CSRF_VALUE)
      .set('Cookie', cookie)
      .send({ delivery_day: DAY, note: 'typed-by-the-user' });
    expect(res.status).toBe(400);
    const all = logLines.join('\n');
    expect(logLines.length).toBeGreaterThan(20);
    for (const secret of [DEMO_PASSWORD, token, 'typed-by-the-user', '"body"', '"tankers":['])
      expect(all.includes(secret), secret.slice(0, 12)).toBe(false);
  });
});
