// The daily purge (SDD 5.5.5, SEC-P5-01) on PostgreSQL: each limit just before and just after, what is never
// deleted, the sample data of November 2026, two purges together, a failure, and its speed while requests go on.
// It follows the real date of the database, so the tests move the rows, never the clock.
import { Client } from 'pg';
import { beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { CSRF_HEADER, CSRF_VALUE } from '@venzini/contracts';
import { PurgeService } from '../../src/core/purge/purge.service';
import { useApiSuite } from '../support/api-suite';
import { until } from '../support/day-lock';
import { DAY, planCalls } from '../support/plan-calls';

const logLines: string[] = [];
const suite = useApiSuite({ logLines });
const { post, postEdit } = planCalls(suite);

const purge = () => suite.app.get(PurgeService).purge();
const TODAY = `(now() AT TIME ZONE 'Africa/Tunis')::date`;
/** SQL of a moment `age` ago; `shift` makes it a little older ('- 1 minute') or younger ('+ 1 minute'). */
const ago = (age: string, shift = '') =>
  `now() - interval '${age}' ${shift && `${shift[0]} interval '${shift.slice(2)}'`}`;

async function rowsOf<T extends object>(sql: string, values: unknown[] = []): Promise<T[]> {
  return (await suite.db.query<T>(sql, values)).rows;
}

/** An old plan nobody decided: both dates 40 days back. */
const OLD_PLAN = {
  day: `${TODAY} - 40`,
  created: ago('40 days'),
  status: 'draft',
  current: false,
  parent: null as string | null,
  constraints: {} as object,
  model: 'fc-stat-1.0.0',
  stop: 'pending',
};

/** Stores one, with a trip, a delivery, its litres, a risk and an edit. */
async function addPlan(row: Partial<typeof OLD_PLAN> = {}): Promise<{ id: string; edit: string }> {
  const { day, created, status, current, parent, constraints, model, stop } = {
    ...OLD_PLAN,
    ...row,
  };
  const [plan] = await rowsOf<{ id: string }>(
    `INSERT INTO plan (delivery_day, kind, parent_plan_id, resource_version_id, data_version, model_versions, status,
       is_current, constraints, total_km, total_minutes, total_litres, created_by, created_at)
     SELECT ${day}, 'optimal', $1, r.resource_version_id, 'dv-test', $2, 'draft', $3, $4, 40, 300, 4000, u.id, ${created}
       FROM (SELECT resource_version_id FROM resource_version LIMIT 1) r,
            (SELECT id FROM app_user WHERE login = 'sara.m') u
     RETURNING plan_id AS id`,
    [parent, { forecast: model }, current, constraints],
  );
  const { id } = plan!;
  await suite.db.query(
    `WITH r AS (
       INSERT INTO route (plan_id, tanker_id, driver_id, color, compartment_plan, est_departure, est_return, km, minutes, litres)
       SELECT '${id}', t.tanker_id, d.driver_id, 'route-1', '[]', now(), now() + interval '5 hours', 40, 300, 4000
         FROM (SELECT tanker_id FROM tanker LIMIT 1) t, (SELECT driver_id FROM driver LIMIT 1) d
       RETURNING route_id
     ), s AS (
       INSERT INTO stop (route_id, plan_id, station_id, stop_order, est_arrival, priority_rank, risk_level, reason,
         uncertain, decision_status, decided_at)
       SELECT route_id, '${id}', 'ST001', 1, now(), 1, 'high', 'Test.', false, '${stop}',
              ${stop === 'pending' ? 'NULL' : 'now()'} FROM r
       RETURNING stop_id
     )
     INSERT INTO stop_quantity (stop_id, fuel_type_id, recommended_l, final_l)
     SELECT stop_id, (SELECT fuel_type_id FROM fuel_type LIMIT 1), 4000, 4000 FROM s`,
  );
  await suite.db.query(
    `INSERT INTO risk (plan_id, type, severity, affected, reason) VALUES ($1, 'RISK-02', 'low', '{}', 'Test.')`,
    [id],
  );
  const [edit] = await rowsOf<{ id: string }>(
    `INSERT INTO plan_edit (plan_id, user_id, kind, before, after)
     SELECT $1, id, 'quantity', '{}', '{}' FROM app_user WHERE login = 'sara.m' RETURNING edit_id AS id`,
    [id],
  );
  // The database refuses new rows in a decided plan, so its status comes last.
  if (status !== 'draft')
    await suite.db.query(`UPDATE plan SET status = '${status}' WHERE plan_id = $1`, [id]);
  return { id, edit: edit!.id };
}

let forecasts = 0;
/** A stored forecast of a model of its own, so only the plans of a test can need it. */
async function addForecast({
  created = ago('40 days'),
  reference = `${TODAY} - 41`,
  model = 'fc-test-old',
} = {}): Promise<string> {
  const id = `FC-test-${++forecasts}`;
  await suite.db.query(
    `INSERT INTO forecast (forecast_id, station_id, fuel_type_id, reference_date, model_version, input_version,
       daily_values, factors, overall_confidence, baseline, created_at)
     SELECT '${id}', station_id, fuel_type_id, ${reference}, '${model}', '${id}', jsonb_build_array(1, 2, 3, 4, 5, 6, 7), '[]', 90, 'own', ${created}
       FROM tank ORDER BY station_id, fuel_type_id LIMIT 1`,
  );
  return id;
}

/** Which of these IDs are still stored. */
async function left(table: string, key: string, ids: string[]): Promise<string[]> {
  const rows = await rowsOf<{ id: string }>(
    `SELECT ${key}::text AS id FROM ${table} WHERE ${key}::text = ANY($1)`,
    [ids],
  );
  return ids.filter((id) => rows.some((r) => r.id === id));
}
const plansLeft = async (...plans: { id: string }[]) =>
  left(
    'plan',
    'plan_id',
    plans.map((p) => p.id),
  );

/** Rows one minute too young are old enough a minute later: a later purge would count them on a slow machine. */
const removeAfterTest = (table: string, key: string, ids: string[]) =>
  onTestFinished(async () => {
    await suite.db.query(`DELETE FROM ${table} WHERE ${key}::text = ANY($1)`, [ids]);
  });

const login = (name: string, password: string) =>
  suite
    .http()
    .post('/api/v1/auth/login')
    .set(CSRF_HEADER, CSRF_VALUE)
    .send({ login: name, password });

describe('each limit, just before and just after', () => {
  it.each([
    ['both dates one day or minute too young', 30, '+ 1 minute', true],
    ['the delivery day too young', 30, '- 1 minute', true],
    ['the creation too young', 31, '+ 1 minute', true],
    ['both more than 30 days old', 31, '- 1 minute', false],
  ])('an undecided plan, %s', async (_name, days, shift, kept) => {
    const plan = await addPlan({ day: `${TODAY} - ${days}`, created: ago('30 days', shift) });
    removeAfterTest('plan', 'plan_id', [plan.id]);
    removeAfterTest('plan_edit', 'plan_id', [plan.id]); // runs first: the last one added does
    await purge();
    expect(await plansLeft(plan)).toEqual(kept ? [plan.id] : []);
    for (const table of ['route', 'stop', 'risk', 'plan_edit'])
      expect(await rowsOf(`SELECT 1 FROM ${table} WHERE plan_id = $1`, [plan.id])).toHaveLength(
        kept ? 1 : 0,
      );
  });

  it('a forecast no plan uses: 30 days', async () => {
    const young = await addForecast({ created: ago('30 days', '+ 1 minute') });
    const old = await addForecast({ created: ago('30 days', '- 1 minute') });
    removeAfterTest('forecast', 'forecast_id', [young, old]);
    await purge();
    expect(await left('forecast', 'forecast_id', [young, old])).toEqual([young]);
  });

  it('a session: 7 days after it was revoked or ended by itself', async () => {
    const add = async (revoked: string, seen: string) => {
      const [row] = await rowsOf<{ id: string }>(
        `INSERT INTO session (id, user_id, last_seen_at, revoked_at)
         SELECT gen_random_uuid(), id, ${seen}, ${revoked} FROM app_user WHERE login = 'karim.b' RETURNING id`,
      );
      return row!.id;
    };
    const kept = [
      await add(ago('7 days', '+ 1 minute'), ago('8 days')),
      await add('NULL', ago('7 days 2 hours', '+ 1 minute')),
    ];
    const gone = [
      await add(ago('7 days', '- 1 minute'), ago('8 days')),
      await add('NULL', ago('7 days 2 hours', '- 1 minute')),
    ];
    removeAfterTest('session', 'id', [...kept, ...gone]);
    await purge();
    expect(await left('session', 'id', [...kept, ...gone])).toEqual(kept);
  });

  it('a login attempt: 90 days', async () => {
    const add = async (at: string) => {
      const [row] = await rowsOf<{ id: string }>(
        `INSERT INTO login_attempt (login, success, at) VALUES ('nobody', false, ${at}) RETURNING id::text`,
      );
      return row!.id;
    };
    const young = await add(ago('90 days', '+ 1 minute'));
    const old = await add(ago('90 days', '- 1 minute'));
    removeAfterTest('login_attempt', 'id', [young, old]);
    await purge();
    expect(await left('login_attempt', 'id', [young, old])).toEqual([young]);
  });
});

describe('what is never deleted, however old', () => {
  it('the log, decided plans, current plans, the plans they need, and their forecasts', async () => {
    const log = await rowsOf('SELECT * FROM decision_log_entry ORDER BY entry_id');
    expect(log.length).toBeGreaterThan(0);

    const decided = await addPlan({ status: 'decided', stop: 'approved', model: 'fc-test-kept' });
    const partly = await addPlan({ status: 'partly_decided', stop: 'approved' });
    // Its status alone does not say it: the delivery and the log entry do.
    const oneApproved = await addPlan({ stop: 'approved' });
    const logged = await addPlan();
    const [entry] = await rowsOf<{ entry_id: string }>(
      `INSERT INTO decision_log_entry (entry_id, decided_at, user_id, scope, plan_id, delivery_day, decision,
         original_recommendation, final_version, was_edited, input_versions, correlation_id)
       SELECT gen_random_uuid(), created_at, created_by, 'plan', plan_id, delivery_day, 'approved', '{}', '{}', false,
              '{}', 'purge-test' FROM plan WHERE plan_id = $1 RETURNING entry_id`,
      [logged.id],
    );
    const grandparent = await addPlan();
    const parent = await addPlan({ parent: grandparent.id });
    const edited = await addPlan();
    const current = await addPlan({
      current: true,
      parent: parent.id,
      constraints: { fixed: [{ edit_id: edited.edit }], rejected: [] },
      model: 'fc-test-current',
    });
    // Made by the engine that chooses: its forecasts are stored under the engine it chose.
    const chosen = await addPlan({
      day: `${TODAY} - 55`,
      status: 'decided',
      model: 'fc-auto-1.0.0',
    });
    const kept = [
      decided,
      partly,
      oneApproved,
      logged,
      grandparent,
      parent,
      edited,
      current,
      chosen,
    ];
    // An undecided plan and the chain below it: all of them go, in any order of parents.
    const gone = [await addPlan()];
    for (let i = 0; i < 3; i++) gone.push(await addPlan({ parent: gone.at(-1)!.id }));
    gone.push(await addPlan({ parent: decided.id }));

    // The plans are for the day 40 days back: the forecasts of 1 and of 7 days before can be theirs.
    const used = [
      await addForecast({ model: 'fc-test-kept', reference: `${TODAY} - 41` }),
      await addForecast({ model: 'fc-test-kept', reference: `${TODAY} - 47` }),
      await addForecast({ model: 'fc-test-current' }),
      await addForecast({ model: 'fc-stat-1.0.0', reference: `${TODAY} - 56` }),
      await addForecast({ model: 'fc-ml-1.0.0', reference: `${TODAY} - 62` }),
    ];
    const unused = [
      await addForecast({ model: 'fc-test-kept', reference: `${TODAY} - 40` }),
      await addForecast({ model: 'fc-test-kept', reference: `${TODAY} - 48` }),
      await addForecast({ model: 'fc-test-other' }),
      await addForecast({ model: 'fc-ml-1.0.0', reference: `${TODAY} - 55` }),
      await addForecast({ model: 'fc-ml-1.0.0', reference: `${TODAY} - 63` }),
    ];
    const contents = async () => {
      const tables: object[][] = [];
      for (const table of ['plan', 'route', 'stop', 'risk', 'plan_edit'])
        tables.push(
          await rowsOf(`SELECT * FROM ${table} WHERE plan_id = ANY($1) ORDER BY 1`, [
            kept.map((p) => p.id),
          ]),
        );
      return tables;
    };
    const before = await contents();
    expect(before.map((rows) => rows.length)).toEqual([9, 9, 9, 9, 9]);

    await purge();
    expect(await contents()).toEqual(before);
    expect(await plansLeft(...gone)).toEqual([]);
    expect(await left('forecast', 'forecast_id', [...used, ...unused])).toEqual(used);
    const after = await rowsOf<{ entry_id: string }>(
      'SELECT * FROM decision_log_entry ORDER BY entry_id',
    );
    expect(after.filter((e) => e.entry_id !== entry!.entry_id)).toEqual(log);
    expect(after).toHaveLength(log.length + 1);
  });

  it('the sample data: a plan made today for 03 Nov 2026 stays, also after a newer one took its place', async () => {
    const first = await post(DAY);
    const second = await post(DAY);
    expect([first.status, second.status]).toEqual([201, 201]);
    const ids = [first, second].map((r) => ({
      id: (r.body as { plan: { plan_id: string } }).plan.plan_id,
    }));
    await purge();
    expect(await plansLeft(...ids)).toEqual(ids.map((p) => p.id));

    // 31 days later: only the replaced one goes. The current one keeps its forecasts and can still be edited.
    await suite.db.query(`UPDATE plan SET created_at = ${ago('31 days')} WHERE plan_id = ANY($1)`, [
      ids.map((p) => p.id),
    ]);
    await suite.db.query(`UPDATE forecast SET created_at = ${ago('31 days')}`);
    const model = `SELECT forecast_id FROM forecast WHERE model_version IN ('fc-stat-1.0.0', 'fc-ml-1.0.0') ORDER BY 1`;
    const used = await rowsOf(model);
    expect(used.length).toBeGreaterThan(0);
    await purge();
    expect(await plansLeft(...ids)).toEqual([ids[1]!.id]);
    expect(await rowsOf(model)).toEqual(used);
    const edit = await postEdit(ids[1]!.id, { kind: 'reset', expected_version: 1 });
    expect(edit.status, JSON.stringify(edit.body)).toBe(200);
  });

  it('the lock after 5 failed logins', async () => {
    for (let i = 0; i < 5; i++) await login('leila.k', 'wrong-password');
    const locked = await login('leila.k', 'wrong-password');
    const code = (r: typeof locked) => (r.body as { error: { code: string } }).error.code;
    await purge();
    const after = await login('leila.k', 'wrong-password');
    expect([after.status, code(after)]).toEqual([locked.status, code(locked)]);
    expect(code(after)).toBe('ERR-AUTH-03');
    expect(
      await rowsOf(
        `SELECT 1 FROM login_attempt WHERE login = 'leila.k' AND at > now() - interval '1 hour'`,
      ),
    ).toHaveLength(5);
  });
});

describe('the job', () => {
  beforeAll(() => purge());

  it('writes the numbers in the log, and nothing of the rows', async () => {
    await addPlan();
    await addForecast();
    await addForecast();
    logLines.length = 0;
    await purge();
    const lines = logLines.map((l) => JSON.parse(l) as object);
    expect(lines).toEqual([
      {
        level: 'info',
        time: expect.any(String) as string,
        context: 'Purge',
        plans: 1,
        forecasts: 2,
        sessions: 0,
        login_attempts: 0,
        runtime_ms: expect.any(Number) as number,
        msg: 'daily purge done',
      },
    ]);
  });

  it('two at the same moment: the second one does nothing', async () => {
    const plan = await addPlan();
    const other = new Client({ connectionString: suite.schema.ownerUrl });
    await other.connect();
    try {
      await other.query('BEGIN');
      await other.query('SELECT * FROM purge_old_rows()');
      logLines.length = 0;
      await purge();
      expect(logLines.join()).toContain('another one is running');
      await other.query('ROLLBACK');
    } finally {
      await other.end();
    }
    expect(await plansLeft(plan)).toEqual([plan.id]);
    await purge();
    expect(await plansLeft(plan)).toEqual([]);
  });

  it('a failure changes nothing, is logged, and the next purge works', async () => {
    const plan = await addPlan();
    const forecast = await addForecast();
    // The last table of the function fails: everything before it must come back.
    await suite.db.query('ALTER TABLE login_attempt RENAME TO login_attempt_away');
    logLines.length = 0;
    try {
      await purge();
    } finally {
      await suite.db.query('ALTER TABLE login_attempt_away RENAME TO login_attempt');
    }
    expect(logLines.map((l) => (JSON.parse(l) as { level: string }).level)).toEqual(['error']);
    expect(await plansLeft(plan)).toEqual([plan.id]);
    expect(await left('forecast', 'forecast_id', [forecast])).toEqual([forecast]);
    expect((await suite.http().get('/api/v1/health')).status).toBe(200);
    await purge();
    expect(await plansLeft(plan)).toEqual([]);
  });

  it('20,000 old forecasts and 2,000 old plans: requests are answered meanwhile', async () => {
    await suite.db.query(
      `INSERT INTO forecast (forecast_id, station_id, fuel_type_id, reference_date, model_version, input_version,
         daily_values, factors, overall_confidence, baseline, created_at)
       SELECT 'FC-many-' || n, t.station_id, t.fuel_type_id, ${TODAY} - 100 - n % 300, 'fc-stat-1.0.0', 'many-' || n,
              s.daily_values, s.factors, 90, 'own', now() - interval '60 days'
         FROM generate_series(1, 20000) n,
              (SELECT station_id, fuel_type_id FROM tank LIMIT 1) t,
              (SELECT daily_values, factors FROM forecast ORDER BY forecast_id LIMIT 1) s`,
    );
    const model = await addPlan();
    await suite.db.query(
      `INSERT INTO plan SELECT (jsonb_populate_record(NULL::plan, to_jsonb(p) || jsonb_build_object('plan_id', next_plan_id()))).*
         FROM plan p, generate_series(1, 2000) WHERE p.plan_id = $1`,
      [model.id],
    );
    const cookie = await suite.loginAs('manager');
    logLines.length = 0;
    let running = true;
    const start = performance.now();
    const work = purge().finally(() => (running = false));
    const times: number[] = [];
    while (running) {
      const sent = performance.now();
      const res = await suite.http().get('/api/v1/plans?day=2026-11-01').set('Cookie', cookie);
      expect([200, 429]).toContain(res.status);
      times.push(performance.now() - sent);
    }
    await work;
    const total = Math.round(performance.now() - start);
    console.log(
      `purge of 22,001 rows: ${total} ms; ${times.length} requests meanwhile, the slowest ${Math.round(Math.max(...times))} ms`,
    );
    const done = logLines.map(
      (l) => JSON.parse(l) as { msg: string; plans?: number; forecasts?: number },
    );
    expect(done.find((l) => l.msg === 'daily purge done')).toMatchObject({
      plans: 2_001,
      forecasts: 20_000,
    });
    expect(times.length).toBeGreaterThan(0);
    expect(Math.max(...times)).toBeLessThan(5_000);
  }, 60_000);
});

it('the app starts it by itself, and again after the wait', async () => {
  const { createTestApp } = await import('../support/test-app');
  const plan = await addPlan();
  // nestjs-pino has one logger for the whole process, so its lines arrive in the first app's `logLines`.
  logLines.length = 0;
  const app = await createTestApp({ schema: suite.schema, purge: { first: 50, next: 50 } });
  try {
    const purges = () => logLines.filter((l) => l.includes('daily purge done')).length;
    await until(() => Promise.resolve(purges() >= 2), 'two purges', 30_000);
  } finally {
    await app.close();
  }
  expect(await plansLeft(plan)).toEqual([]);
}, 60_000);
