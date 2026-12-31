// P4-T4 API-08 PATCH /trips/{routeId} (SDD 5.6.3, SEQ-08, 5.8 SM-03, 5.10.3; SRS FR-79, FR-84, BR-29;
// TC-FR-79, TC-FR-84) through HTTP, the real Nest app and PostgreSQL, on the fixed demo clock
// (NOW = 02 Nov 2026 08:00 Tunis time):
// - roles: dispatcher only (manager and admin 403, no session 401 ERR-AUTH-05);
// - the body first (400 naming the field), then the trip (404), even for an unknown trip;
// - SM-03 state transition table, every cell, each on a fresh trip;
// - time boundary values and the cancel reason's length;
// - FR-79 precondition decision table (current plan × plan status × approved stop), nothing written on
//   409; the trips API-08 accepts are the ones API-P3 lists;
// - FR-84: 8 h 00 → 8 h 45 = +45 min, +9.4 %; the gap from the latest stored departure;
// - gray box: trip columns, who and when are stored; nothing else in the route, plan or stops changes;
// - the day lock never blocks API-08 (a test connection holds 01 Nov's lock);
// - the same-trip race: cancel and departure forced to overlap on the trip's row lock: one 200, one 409.
import { CSRF_HEADER, CSRF_VALUE, type TripStatus } from '@venzini/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { FixedClock } from '../../src/testing/fixed-clock';
import { SM03_DEP, SM03_REQUESTS, SM03_RET, SM03_TABLE } from '../../src/testing/sm-03';
import { DRAFT_ROUTE_ID, insertDraftPlan } from '../support/draft-plan';
import { dayLockWaiters, holdDayLock, until } from '../support/day-lock';
import { ACCOUNTS } from '../support/accounts';
import { useApiSuite, type Role } from '../support/api-suite';

const TRIPS = '/api/v1/trips';
const NOW = '2026-11-02T07:00:00.000Z'; // the demo clock: 02 Nov 2026 08:00 Tunis time
const DEP = SM03_DEP;
const RET = SM03_RET;
const plusS = (iso: string, s: number) => new Date(Date.parse(iso) + s * 1000).toISOString();

const clock = new FixedClock(NOW);
const suite = useApiSuite({ clock });
const http = () => suite.http();
const loginAs = (role: Role) => suite.loginAs(role);

async function patch(routeId: string, body: unknown, role: keyof typeof ACCOUNTS = 'dispatcher') {
  return http()
    .patch(`${TRIPS}/${encodeURIComponent(routeId)}`)
    .set(CSRF_HEADER, CSRF_VALUE)
    .set('Cookie', await loginAs(role))
    .send(body as object);
}

function expectError(res: request.Response, status: number, code: string, field?: string) {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  expect(res.body.error.code).toBe(code);
  if (field !== undefined) expect(res.body.error.field).toBe(field);
}

function expectNotChangeable(res: request.Response) {
  expectError(res, 409, 'ERR-VAL-04');
  expect(res.body.error.message).toBe(
    'The plan for 01 Nov 2026 is already decided. This data can no longer be changed.',
  );
}

interface TripOptions {
  plan?: 'draft' | 'edited' | 'partly_decided' | 'decided';
  /** False: the copy is not 01 Nov's current plan (default: it is, as API-P3 requires). */
  current?: boolean;
  /** One stop per entry (copied from R-09, which has two), with this decision. */
  stops?: ('approved' | 'rejected' | 'pending')[];
  status?: TripStatus;
  est?: [string, string];
}

/** The trip columns a trip in each SM-03 state has (returned: 8 h 45 on an 8 h 00 estimate). */
const STATE_COLUMNS: Record<
  TripStatus,
  { departure: string | null; ret: string | null; gap: number | null; reason: string | null }
> = {
  planned: { departure: null, ret: null, gap: null, reason: null },
  departed: { departure: DEP, ret: null, gap: null, reason: null },
  returned: { departure: DEP, ret: RET, gap: 45, reason: null },
  cancelled: { departure: null, ret: null, gap: null, reason: 'Tanker breakdown' },
};

/**
 * Gray-box set-up only: 01 Nov's current plan stops being current, so a copy can take its place (one
 * current plan per day). That plan is decided, and the decided-plan trigger refuses any change to it,
 * so the trigger is switched off for this one UPDATE, inside a transaction. The app never does this.
 * On any failure the `finally` rolls the transaction back, and the rollback also undoes the switch-off
 * (PostgreSQL DDL is transactional): the trigger is never left off. `afterEach` checks it.
 */
async function retireCurrentPlan(): Promise<void> {
  await suite.db.query('BEGIN');
  let committed = false;
  try {
    await suite.db.query('ALTER TABLE plan DISABLE TRIGGER plan_decided_read_only');
    await suite.db.query(
      `UPDATE plan SET is_current = false WHERE delivery_day = '2026-11-01' AND is_current`,
    );
    await suite.db.query('ALTER TABLE plan ENABLE TRIGGER plan_decided_read_only');
    await suite.db.query('COMMIT');
    committed = true;
  } finally {
    if (!committed) await suite.db.query('ROLLBACK');
  }
}

/** The decided-plan trigger is on after every test (`retireCurrentPlan` never leaves it off). */
afterEach(async () => {
  const t = await suite.db.query<{ tgenabled: string }>(
    `SELECT tgenabled FROM pg_trigger
      WHERE tgname = 'plan_decided_read_only' AND tgrelid = 'plan'::regclass`,
  );
  expect(t.rows[0]?.tgenabled).toBe('O'); // 'O': enabled; 'D': disabled
});

/**
 * A fresh trip of its own: a copy of 01 Nov's decided plan PL-2204, its route R-09 and R-09's stops,
 * built while the copy is a draft (made 01 Nov's current plan unless `current: false`), then given the
 * plan status asked for (the decided-plan trigger only allows the trip columns once it is decided).
 * Default: current, decided, two approved stops, planned, estimated 05:00 → 13:00 UTC (8 h 00).
 */
async function newTrip(o: TripOptions = {}): Promise<string> {
  const plan = await suite.db.query<{ plan_id: string }>(
    `INSERT INTO plan SELECT (jsonb_populate_record(NULL::plan, to_jsonb(p) || jsonb_build_object(
       'plan_id', next_plan_id(), 'status', 'draft', 'is_current', false))).*
       FROM plan p WHERE plan_id = 'PL-2204' RETURNING plan_id`,
  );
  const planId = plan.rows[0]!.plan_id;
  const [estDep, estRet] = o.est ?? ['2026-11-01T05:00:00.000Z', '2026-11-01T13:00:00.000Z'];
  const status = o.status ?? 'planned';
  const { departure, ret, gap, reason } = STATE_COLUMNS[status];
  const route = await suite.db.query<{ route_id: string }>(
    `INSERT INTO route SELECT (jsonb_populate_record(NULL::route, to_jsonb(r) || jsonb_build_object(
       'route_id', next_route_id(), 'plan_id', $1::text, 'est_departure', $2::timestamptz,
       'est_return', $3::timestamptz, 'trip_status', $4::text, 'actual_departure', $5::timestamptz,
       'actual_return', $6::timestamptz, 'time_gap_min', $7::int, 'cancel_reason', $8::text,
       'trip_updated_by', NULL, 'trip_updated_at', NULL))).*
       FROM route r WHERE route_id = 'R-09' RETURNING route_id`,
    [planId, estDep, estRet, status, departure, ret, gap, reason],
  );
  const routeId = route.rows[0]!.route_id;
  const decisions = o.stops ?? ['approved', 'approved'];
  for (const [i, decision] of decisions.entries())
    await suite.db.query(
      `INSERT INTO stop SELECT (jsonb_populate_record(NULL::stop, to_jsonb(s) || jsonb_build_object(
         'stop_id', next_stop_id(), 'plan_id', $1::text, 'route_id', $2::text,
         'decision_status', $3::text))).*
         FROM stop s WHERE route_id = 'R-09' ORDER BY stop_order OFFSET $4 LIMIT 1`,
      [planId, routeId, decision, i],
    );
  if (o.current ?? true) await retireCurrentPlan();
  await suite.db.query(
    `UPDATE plan SET status = $2::plan_status, is_current = $3 WHERE plan_id = $1`,
    [planId, o.plan ?? 'decided', o.current ?? true],
  );
  return routeId;
}

interface StoredTrip {
  trip_status: TripStatus;
  actual_departure: Date | null;
  actual_return: Date | null;
  time_gap_min: number | null;
  cancel_reason: string | null;
  trip_updated_by: string | null;
  trip_updated_at: Date | null;
  rest: unknown;
}

/** The trip columns as stored, and every other column of the route row (`rest`). */
async function stored(routeId: string): Promise<StoredTrip> {
  const r = await suite.db.query<StoredTrip>(
    `SELECT trip_status, actual_departure, actual_return, time_gap_min, cancel_reason,
            trip_updated_by, trip_updated_at,
            to_jsonb(r) - ARRAY['actual_departure', 'actual_return', 'time_gap_min', 'trip_status',
              'cancel_reason', 'trip_updated_by', 'trip_updated_at', 'updated_at'] AS rest
       FROM route r WHERE route_id = $1`,
    [routeId],
  );
  return r.rows[0]!;
}

async function karimId(): Promise<string> {
  const r = await suite.db.query<{ id: string }>(`SELECT id FROM app_user WHERE login = 'karim.b'`);
  return r.rows[0]!.id;
}

describe('roles (FR-04, FR-79: manager and admin cannot record times)', () => {
  it('the dispatcher records a departure: 200 with the Trip', async () => {
    const id = await newTrip();
    const res = await patch(id, { actual_departure: DEP });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      route_id: id,
      trip_status: 'departed',
      actual_departure: DEP,
    });
  });

  it.each(['manager', 'admin'] as const)(
    'refuses the %s: 403 ERR-AUTH-04, nothing written',
    async (role) => {
      const id = await newTrip();
      expectError(await patch(id, { actual_departure: DEP }, role), 403, 'ERR-AUTH-04');
      expect((await stored(id)).trip_status).toBe('planned');
    },
  );

  it('refuses a caller with no session: 401 ERR-AUTH-05', async () => {
    const res = await http()
      .patch(`${TRIPS}/R-09`)
      .set(CSRF_HEADER, CSRF_VALUE)
      .send({ actual_departure: DEP });
    expectError(res, 401, 'ERR-AUTH-05');
  });
});

describe('the body first, then the trip', () => {
  it.each([
    ['an empty body', {}, 'ERR-VAL-02', undefined],
    ['an unknown field', { actual_departure: DEP, note: 'x' }, 'ERR-VAL-02', 'note'],
    [
      'a time that is not ISO',
      { actual_departure: '01/11/2026 05:00' },
      'ERR-VAL-02',
      'actual_departure',
    ],
    ['cancel false', { cancel: false, reason: 'x' }, 'ERR-VAL-02', 'cancel'],
    ['cancel without a reason', { cancel: true }, 'ERR-VAL-01', 'reason'],
    [
      'cancel with a time',
      { cancel: true, reason: 'x', actual_departure: DEP },
      'ERR-VAL-02',
      'actual_departure',
    ],
  ])('%s → 400 naming the field', async (_case, body, code, field) => {
    const id = await newTrip();
    expectError(await patch(id, body), 400, code, field);
  });

  it('an unknown trip with a bad body is 400 (the body is checked first)', async () => {
    expectError(await patch('R-99999', { cancel: false }), 400, 'ERR-VAL-02', 'cancel');
  });

  it.each([['R-99999'], ['x'.repeat(100)], ["R-09' OR '1'='1"]])(
    'an unknown trip %s is 404 ERR-API-01, never a 500',
    async (id) => {
      expectError(await patch(id, { actual_departure: DEP }), 404, 'ERR-API-01');
    },
  );
});

describe('SM-03 state transition table (every state × every request), each on a fresh trip', () => {
  it.each(SM03_TABLE)('%s + %s → %s', async (state, req, expected, field) => {
    const id = await newTrip({ status: state });
    const before = await stored(id);
    const res = await patch(id, SM03_REQUESTS[req]);
    if (expected === 'ERR-VAL-04') expectNotChangeable(res);
    else if (expected === 'ERR-VAL-01') expectError(res, 400, 'ERR-VAL-01', field);
    else {
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.trip_status).toBe(expected);
      expect((await stored(id)).trip_status).toBe(expected);
      return;
    }
    expect(await stored(id)).toEqual(before);
  });
});

describe('time boundary values (fixed now) and the cancel reason', () => {
  it.each([
    ['departure = now', { actual_departure: NOW }, 200, undefined],
    ['departure = now + 1 s', { actual_departure: plusS(NOW, 1) }, 400, 'actual_departure'],
    ['return = departure', { actual_departure: DEP, actual_return: DEP }, 400, 'actual_return'],
    [
      'return = departure + 1 s',
      { actual_departure: DEP, actual_return: plusS(DEP, 1) },
      200,
      undefined,
    ],
    ['return = now', { actual_departure: DEP, actual_return: NOW }, 200, undefined],
    [
      'return = now + 1 s (deviation)',
      { actual_departure: DEP, actual_return: plusS(NOW, 1) },
      400,
      'actual_return',
    ],
  ])('%s → %i', async (_case, body, status, field) => {
    const id = await newTrip();
    const res = await patch(id, body);
    if (status === 400) expectError(res, 400, 'ERR-VAL-02', field);
    else expect(res.status, JSON.stringify(res.body)).toBe(200);
  });

  it('the refusals name the rule', async () => {
    const id = await newTrip();
    expect((await patch(id, { actual_departure: plusS(NOW, 1) })).body.error.message).toBe(
      "Actual departure: can't be in the future",
    );
    expect(
      (await patch(id, { actual_departure: DEP, actual_return: DEP })).body.error.message,
    ).toBe('Actual return: must be after the departure');
  });

  it.each([
    ['1 character', 'x', 200],
    ['200 characters', 'x'.repeat(200), 200],
    ['201 characters', 'x'.repeat(201), 400],
    ['only spaces', '   ', 400],
  ])('a reason of %s → %i', async (_case, reason, status) => {
    const id = await newTrip();
    const res = await patch(id, { cancel: true, reason });
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    if (status === 400) expect(res.body.error.field).toBe('reason');
  });

  it('the reason is stored trimmed', async () => {
    const id = await newTrip();
    await patch(id, { cancel: true, reason: '  Tanker breakdown  ' });
    expect((await stored(id)).cancel_reason).toBe('Tanker breakdown');
  });
});

describe('FR-79 precondition: a decided plan and at least one approved stop', () => {
  it.each([
    ['draft', ['approved', 'approved']],
    ['edited', ['approved', 'approved']],
    ['partly_decided', ['approved', 'pending']],
    ['decided', ['rejected', 'rejected']],
    ['decided', []],
  ] as const)('plan %s with stops %j → 409 ERR-VAL-04, nothing written', async (plan, stops) => {
    const id = await newTrip({ plan, stops: [...stops] });
    const before = await stored(id);
    expectNotChangeable(await patch(id, { actual_departure: DEP }));
    expect(await stored(id)).toEqual(before);
  });

  it('decided with one approved stop of two → 200', async () => {
    const id = await newTrip({ stops: ['rejected', 'approved'] });
    expect((await patch(id, { actual_departure: DEP })).status).toBe(200);
  });

  it("a decided plan that is no longer the day's current plan → 409, nothing written; API-P3 never lists it", async () => {
    const old = await newTrip({ current: false });
    const listed = await http()
      .get(`${TRIPS}?day=2026-11-01`)
      .set('Cookie', await loginAs('dispatcher'));
    expect(listed.body.items.map((t: { route_id: string }) => t.route_id)).not.toContain(old);
    const before = await stored(old);
    expectNotChangeable(await patch(old, { actual_departure: DEP }));
    expect(await stored(old)).toEqual(before);
  });

  it('the trip of the current decided plan is listed by API-P3 and accepted (the same rule)', async () => {
    const id = await newTrip();
    const listed = await http()
      .get(`${TRIPS}?day=2026-11-01`)
      .set('Cookie', await loginAs('dispatcher'));
    expect(listed.body.items.map((t: { route_id: string }) => t.route_id)).toEqual([id]);
    expect((await patch(id, { actual_departure: DEP })).status).toBe(200);
  });

  it('a trip of an open 03 Nov plan → 409 (03 Nov 2026)', async () => {
    await insertDraftPlan(suite.db);
    const res = await patch(DRAFT_ROUTE_ID, { actual_departure: DEP });
    expectError(res, 409, 'ERR-VAL-04');
    expect(res.body.error.message).toContain('03 Nov 2026');
  });

  it('the precondition comes before the times: an undecided plan with a future time → 409', async () => {
    const id = await newTrip({ plan: 'draft' });
    expectNotChangeable(await patch(id, { actual_departure: plusS(NOW, 60) }));
  });
});

describe('FR-84 gap, stored with the return', () => {
  it('8 h 00 estimated, 8 h 45 actual → +45 min, +9.4 % (the acceptance example)', async () => {
    const id = await newTrip();
    const res = await patch(id, { actual_departure: DEP, actual_return: RET });
    expect(res.body).toMatchObject({
      trip_status: 'returned',
      time_gap_min: 45,
      time_gap_pct: 9.4,
    });
    expect((await stored(id)).time_gap_min).toBe(45);
  });

  it('an early return: 6 h 20 estimated, 6 h 10 actual → −10 min, −2.6 %', async () => {
    const id = await newTrip({ est: ['2026-11-01T04:00:00.000Z', '2026-11-01T10:20:00.000Z'] });
    const res = await patch(id, {
      actual_departure: '2026-11-01T04:05:00.000Z',
      actual_return: '2026-11-01T10:15:00.000Z',
    });
    expect(res.body).toMatchObject({ time_gap_min: -10, time_gap_pct: -2.6 });
  });

  it('departure, a correction, then the return: the gap uses the corrected departure', async () => {
    const id = await newTrip();
    await patch(id, { actual_departure: DEP });
    expect((await stored(id)).time_gap_min).toBeNull();
    await patch(id, { actual_departure: '2026-11-01T05:30:00.000Z' });
    const res = await patch(id, { actual_return: RET });
    expect(res.body).toMatchObject({
      actual_departure: '2026-11-01T05:30:00.000Z',
      time_gap_min: 15,
    });
    expect((await stored(id)).time_gap_min).toBe(15);
  });

  it('a correction and the return in one request: the gap uses the departure sent', async () => {
    const id = await newTrip({ status: 'departed' });
    const res = await patch(id, {
      actual_departure: '2026-11-01T04:45:00.000Z',
      actual_return: RET,
    });
    expect(res.body.time_gap_min).toBe(60);
  });

  it('a cancelled trip has no gap', async () => {
    const id = await newTrip();
    const res = await patch(id, { cancel: true, reason: 'Tanker breakdown' });
    expect(res.body).toMatchObject({
      trip_status: 'cancelled',
      time_gap_min: null,
      time_gap_pct: null,
    });
  });
});

describe('what the database stores (gray box)', () => {
  it('who and when (fixed clock); no other route column, the plan or its stops change', async () => {
    const id = await newTrip();
    const planOf = async () =>
      (
        await suite.db.query(
          `SELECT to_jsonb(p) AS p FROM plan p JOIN route r USING (plan_id) WHERE route_id = $1`,
          [id],
        )
      ).rows[0];
    const stopsOf = async () =>
      (
        await suite.db.query(
          `SELECT to_jsonb(s) AS s FROM stop s WHERE route_id = $1 ORDER BY stop_id`,
          [id],
        )
      ).rows;
    const [before, plan, stops] = [await stored(id), await planOf(), await stopsOf()];

    await patch(id, { actual_departure: DEP, actual_return: RET });

    const after = await stored(id);
    expect(after).toMatchObject({
      trip_status: 'returned',
      actual_departure: new Date(DEP),
      actual_return: new Date(RET),
      time_gap_min: 45,
      cancel_reason: null,
      trip_updated_by: await karimId(),
      trip_updated_at: new Date(NOW),
    });
    expect(after.rest).toEqual(before.rest);
    expect(await planOf()).toEqual(plan);
    expect(await stopsOf()).toEqual(stops);
  });
});

describe('the day lock never blocks API-08 (SDD 5.10.3)', () => {
  it("while a connection holds 01 Nov's lock, recording a 01 Nov departure answers 200 at once", async () => {
    const id = await newTrip();
    const locked = await suite.db.query<{ locked: boolean }>(
      `SELECT resource_day_is_locked('2026-11-01') AS locked`,
    );
    expect(locked.rows[0]!.locked).toBe(true); // a decided, locked day (BR-30)

    const lock = await holdDayLock(suite.schema.ownerUrl, '2026-11-01');
    try {
      const started = Date.now();
      const res = await patch(id, { actual_departure: DEP });
      const ms = Date.now() - started;
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.trip_status).toBe('departed');
      expect(ms).toBeLessThan(1_000);
      expect(await dayLockWaiters(suite.db, '2026-11-01', suite.schema.name)).toBe(0);
    } finally {
      await lock.release();
    }
  });
});

describe("the same-trip race: the trip's row lock (FOR UPDATE)", () => {
  /** Requests of this test's app waiting on a row lock. */
  async function lockWaiters(): Promise<number> {
    const r = await suite.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE application_name = $1 AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`,
      [suite.schema.name],
    );
    return r.rows[0]!.n;
  }

  it('a cancel and a departure at the same moment: one 200, one 409, the trip as the winner left it', async () => {
    const id = await newTrip();
    // A connection of its own holds the trip's row until both requests are waiting for it.
    const holder = new Client({ connectionString: suite.schema.ownerUrl });
    await holder.connect();
    await holder.query('BEGIN');
    await holder.query('SELECT route_id FROM route WHERE route_id = $1 FOR UPDATE', [id]);
    let results: request.Response[];
    try {
      const cancel = patch(id, { cancel: true, reason: 'Tanker breakdown' }).then((r) => r);
      const depart = patch(id, { actual_departure: DEP }).then((r) => r);
      await until(async () => (await lockWaiters()) === 2, 'both requests waiting on the trip row');
      await holder.query('COMMIT');
      results = await Promise.all([cancel, depart]);
    } finally {
      await holder.end();
    }

    const statuses = results.map((r) => r.status).sort((a, b) => a - b);
    expect(statuses, JSON.stringify(results.map((r) => r.body))).toEqual([200, 409]);
    const trip = await stored(id);
    if (results[0]!.status === 200)
      expect(trip).toMatchObject({ trip_status: 'cancelled', actual_departure: null });
    else expect(trip).toMatchObject({ trip_status: 'departed', cancel_reason: null });
  });
});
