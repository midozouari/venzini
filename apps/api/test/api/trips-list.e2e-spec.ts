// P4-T5 API-P3 GET /trips?day= (SDD 5.6.1, 5.6.3; SRS FR-79, FR-84; UI-04 Trips tab) through HTTP, the
// real Nest app and PostgreSQL:
// - a day with trips (decided 01 Nov: 6 trips by route ID, the FR-84 gap in minutes and %), a day
//   without a plan, a day before its decision (draft 03 Nov; a partly decided plan), a bad day;
// - only the decided current plan's routes with an approved stop: not an older plan of the same day, not
//   a route whose stops were all rejected;
// - paging boundaries: page_size 1 / 200 / 0 / 201, the last page, a page past the end, page 0;
// - roles: dispatcher and manager read, admin 403, no session 401.
import type { NestExpressApplication } from '@nestjs/platform-express';
import { CSRF_HEADER, CSRF_VALUE, TripList } from '@venzini/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seed } from '../../prisma/seed-core';
import { FixedClock } from '../../src/testing/fixed-clock';
import { ACCOUNTS, DEMO_PASSWORD } from '../support/route-cases';
import { createTestApp, resetRateLimits, TestSchema } from '../support/test-app';

const TRIPS = '/api/v1/trips';
const NOW = '2026-11-02T07:00:00.000Z'; // the demo clock: 02 Nov 2026 08:00 Tunis time
const PAST = '2026-11-01';
const PAST_IDS = ['R-07', 'R-08', 'R-09', 'R-10', 'R-11', 'R-12'];

const schema = new TestSchema();
const cookies = new Map<string, string>();
let app: NestExpressApplication;
let db: Client;

beforeAll(async () => {
  await schema.create();
  await seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD });
  app = await createTestApp({ schema, clock: new FixedClock(NOW) });
  db = new Client({ connectionString: schema.ownerUrl });
  await db.connect();
}, 120_000);

afterAll(async () => {
  await db?.end();
  await app?.close();
  await schema.drop();
});

beforeEach(() => resetRateLimits(app));

const http = () => request(app.getHttpServer());

async function loginAs(role: keyof typeof ACCOUNTS): Promise<string> {
  const known = cookies.get(role);
  if (known) return known;
  const res = await http()
    .post('/api/v1/auth/login')
    .set(CSRF_HEADER, CSRF_VALUE)
    .send({ login: ACCOUNTS[role], password: DEMO_PASSWORD });
  expect(res.status, `login ${role}`).toBe(200);
  const cookie = (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
  cookies.set(role, cookie);
  return cookie;
}

async function list(query: string, role: keyof typeof ACCOUNTS = 'dispatcher') {
  return http()
    .get(`${TRIPS}?${query}`)
    .set('Cookie', await loginAs(role));
}

async function page(query: string): Promise<TripList> {
  const res = await list(query);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return TripList.parse(res.body);
}

const ids = (l: TripList) => l.items.map((t) => t.route_id);

/** A copy of 01 Nov's plan PL-2204 on `day`, as a draft (its routes can still be added). */
async function newPlan(day: string, current: boolean): Promise<string> {
  const r = await db.query<{ plan_id: string }>(
    `INSERT INTO plan SELECT (jsonb_populate_record(NULL::plan, to_jsonb(p) || jsonb_build_object(
       'plan_id', next_plan_id(), 'delivery_day', $1::date, 'status', 'draft',
       'is_current', $2::boolean))).*
       FROM plan p WHERE plan_id = 'PL-2204' RETURNING plan_id`,
    [day, current],
  );
  return r.rows[0]!.plan_id;
}

/** A copy of a 01 Nov route (and its stops, with this decision) in the plan; returns its route ID. */
async function newRoute(
  planId: string,
  decision: 'approved' | 'rejected',
  source = 'R-09',
): Promise<string> {
  const r = await db.query<{ route_id: string }>(
    `INSERT INTO route SELECT (jsonb_populate_record(NULL::route, to_jsonb(r) || jsonb_build_object(
       'route_id', next_route_id(), 'plan_id', $1::text))).*
       FROM route r WHERE route_id = $2 RETURNING route_id`,
    [planId, source],
  );
  const routeId = r.rows[0]!.route_id;
  await db.query(
    `INSERT INTO stop SELECT (jsonb_populate_record(NULL::stop, to_jsonb(s) || jsonb_build_object(
       'stop_id', next_stop_id(), 'plan_id', $1::text, 'route_id', $2::text,
       'decision_status', $3::text))).*
       FROM stop s WHERE route_id = $4`,
    [planId, routeId, decision, source],
  );
  return routeId;
}

async function setStatus(planId: string, status: string) {
  await db.query(`UPDATE plan SET status = $2::plan_status WHERE plan_id = $1`, [planId, status]);
}

describe('which trips a day lists', () => {
  it('decided 01 Nov: its 6 trips by route ID, page 1 of 50 by default, all Trip fields', async () => {
    const l = await page(`day=${PAST}`);
    expect([l.page, l.page_size, l.total]).toEqual([1, 50, 6]);
    expect(ids(l)).toEqual(PAST_IDS);
    expect(l.items.map((t) => t.trip_status)).toEqual([
      'returned',
      'returned',
      'planned',
      'returned',
      'departed',
      'planned',
    ]);
    expect(l.items[0]).toMatchObject({
      plan_id: 'PL-2204',
      delivery_day: PAST,
      tanker_id: 'T-01',
      driver: { driver_id: 'D-04' },
      cancel_reason: null,
    });
  });

  it('FR-84 gap % computed when read: R-07 8 h 00 → 8 h 45 = +45 min, +9.4 %; R-08 −10 min, −2.6 %', async () => {
    const l = await page(`day=${PAST}`);
    expect(l.items[0]).toMatchObject({ route_id: 'R-07', time_gap_min: 45, time_gap_pct: 9.4 });
    expect(l.items[1]).toMatchObject({ route_id: 'R-08', time_gap_min: -10, time_gap_pct: -2.6 });
    expect(l.items[2]).toMatchObject({ route_id: 'R-09', time_gap_min: null, time_gap_pct: null });
  });

  it('a day without a plan: an empty list', async () => {
    expect(await page('day=2026-12-25')).toEqual({ items: [], page: 1, page_size: 50, total: 0 });
  });

  it('before the decision: the draft 03 Nov plan lists nothing', async () => {
    expect((await page('day=2026-11-03')).total).toBe(0);
  });

  it('a partly decided plan lists nothing; once decided, only its routes with an approved stop', async () => {
    const day = '2026-11-21';
    const plan = await newPlan(day, true);
    const approved = await newRoute(plan, 'approved');
    await newRoute(plan, 'rejected', 'R-10');
    await setStatus(plan, 'partly_decided');
    expect((await page(`day=${day}`)).total).toBe(0);

    await setStatus(plan, 'decided');
    const l = await page(`day=${day}`);
    expect(ids(l)).toEqual([approved]);
    expect(l.total).toBe(1);
  });

  it('only the current plan: an older decided plan of the same day is not listed', async () => {
    const day = '2026-11-22';
    const old = await newPlan(day, false);
    await newRoute(old, 'approved');
    await setStatus(old, 'decided');
    const current = await newPlan(day, true);
    const route = await newRoute(current, 'approved');
    await setStatus(current, 'decided');
    expect(ids(await page(`day=${day}`))).toEqual([route]);
  });

  it.each([['2026-02-30'], ['2026-11-1'], ['01-11-2026'], ['']])(
    'a bad day %j → 400 ERR-VAL-02 on day',
    async (day) => {
      const res = await list(`day=${day}`);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({ code: 'ERR-VAL-02', field: 'day' });
    },
  );

  it('no day at all → 400 ERR-VAL-01 on day', async () => {
    const res = await list('page=1');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'ERR-VAL-01', field: 'day' });
  });
});

describe('paging boundaries (SDD 5.6.1: page 1, page_size 50 by default, max 200)', () => {
  it.each([
    ['page_size=1', 1, 1, ['R-07']],
    ['page_size=1&page=6', 6, 1, ['R-12']],
    ['page_size=4&page=2', 2, 4, ['R-11', 'R-12']],
    ['page_size=6', 1, 6, PAST_IDS],
    ['page_size=200', 1, 200, PAST_IDS],
    ['page_size=4&page=3', 3, 4, []],
    ['page=99', 99, 50, []],
  ])('%s → page %i of size %i', async (q, pageNo, size, expected) => {
    const l = await page(`day=${PAST}&${q}`);
    expect([l.page, l.page_size, l.total]).toEqual([pageNo, size, 6]);
    expect(ids(l)).toEqual(expected);
  });

  it.each([
    ['page_size=0', 'page_size'],
    ['page_size=201', 'page_size'],
    ['page_size=1.5', 'page_size'],
    ['page=0', 'page'],
    ['page=abc', 'page'],
  ])('%s → 400 ERR-VAL-02 naming the field', async (q, field) => {
    const res = await list(`day=${PAST}&${q}`);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'ERR-VAL-02', field });
  });
});

describe('roles (SDD 6.1.1: dispatcher and manager; FR-04)', () => {
  it.each(['dispatcher', 'manager'] as const)('the %s reads the list', async (role) => {
    const res = await list(`day=${PAST}`, role);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(6);
  });

  it('the admin gets 403 ERR-AUTH-04', async () => {
    const res = await list(`day=${PAST}`, 'admin');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ERR-AUTH-04');
  });

  it('no session gets 401 ERR-AUTH-05', async () => {
    const res = await http().get(`${TRIPS}?day=${PAST}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('ERR-AUTH-05');
  });
});
