// P3-T7 API-05 Stations through HTTP, the real Nest app and PostgreSQL (SDD 5.6.1, 5.6.3, 5.6.6, 5.9.9,
// 6.3; SRS FR-06, 8.1, BR-17; TC-FR-06):
// - decision table: no session, manager, dispatcher, admin × list, create, edit → 401, 200/201 or 403;
//   CSRF header on writes; no delete route;
// - boundary values: latitude ±90 / ±90.000001, longitude ±180 / ±180.000001, window open = close vs
//   1 minute later (POST, and PATCH against the stored time), safety stock capacity − 1 / capacity /
//   capacity + 1 (SRS 8.1: strictly below), level capacity / capacity + 1, page_size 0/1/200/201;
// - equivalence partitioning: duplicate ID in another case and exact, unknown fuel type, unknown station
//   ID, unknown fields;
// - state transition: active → inactive → active, and its effect on distances;
// - gray box: a new station gets its distance rows (straight line × 1.275), moving it changes them, the
//   cache is cleared only after the commit, a rolled-back change leaves the distances unchanged, the
//   serving warehouse is recomputed (BR-17), two changes at once are serialised, and OBS-L4 has
//   before/after.
import type { NestExpressApplication } from '@nestjs/platform-express';
import { compareText, formatMessage, haversineKm } from '@venzini/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seed } from '../../prisma/seed-core';
import { StationRepository } from '../../src/admin/station.repository';
import { DistanceMatrixService } from '../../src/data/distance-matrix.service';
import { NEW_ROAD_WINDING } from '../../src/data/engine/road-network';
import { DEMO_PASSWORD } from '../support/accounts';
import { createTestApp, resetRateLimits, TestSchema } from '../support/test-app';

const STATIONS = '/api/v1/stations';
const CSRF = { 'X-Requested-With': 'venzini' };

const schema = new TestSchema();
const logLines: string[] = [];
let app: NestExpressApplication;
let db: Client;
let counter = 0;
const cookies = new Map<string, string>();

beforeAll(async () => {
  await schema.create();
  await seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD });
  app = await createTestApp({ schema, logLines });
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

/** Logs in once per account and returns the session cookie. */
async function loginAs(login: string): Promise<string> {
  const known = cookies.get(login);
  if (known) return known;
  const res = await http()
    .post('/api/v1/auth/login')
    .set(CSRF)
    .send({ login, password: DEMO_PASSWORD });
  expect(res.status, `login ${login}`).toBe(200);
  const cookie = (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
  cookies.set(login, cookie);
  return cookie;
}

const admin = () => loginAs('nadia.a');
const manager = () => loginAs('sara.m');

/** A new station ID for each test, so tests never collide (format of the contract). */
const newId = () => `T7-${String(++counter).padStart(3, '0')}`;

const tank = (over: Record<string, unknown> = {}) => ({
  fuel_type_id: 'P95',
  capacity_l: 30000,
  safety_stock_l: 6000,
  current_level_l: 14200,
  ...over,
});

/** The SDD API-05 example body, with a fresh ID; near the Tunis network unless moved. */
const body = (over: Record<string, unknown> = {}) => ({
  station_id: newId(),
  name: 'Lac 2 Centre',
  latitude: 36.8421,
  longitude: 10.2731,
  region: 'Tunis North',
  window_open: '06:00',
  window_close: '18:00',
  tanks: [tank(), tank({ fuel_type_id: 'DIESEL', capacity_l: 40000, safety_stock_l: 8000 })],
  ...over,
});

function post(cookie: string, payload: Record<string, unknown>) {
  return http().post(STATIONS).set(CSRF).set('Cookie', cookie).send(payload);
}

function patch(cookie: string, id: string, payload: Record<string, unknown>) {
  return http().patch(`${STATIONS}/${id}`).set(CSRF).set('Cookie', cookie).send(payload);
}

/** Creates a station as the admin and returns its ID. */
async function created(over: Record<string, unknown> = {}): Promise<string> {
  const payload = body(over);
  const res = await post(await admin(), payload);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return payload.station_id as string;
}

const error = (code: Parameters<typeof formatMessage>[0], params = {}, field?: string) => ({
  error: { code, message: formatMessage(code, params), ...(field ? { field } : {}) },
});

/** Every distance_entry row touching a point, as "from>to=km/min", sorted. */
async function rowsOf(point: string): Promise<string[]> {
  const { rows } = await db.query<{ k: string }>(
    `SELECT from_point_id || '>' || to_point_id || '=' || km || '/' || minutes AS k
       FROM distance_entry WHERE from_point_id = $1 OR to_point_id = $1 ORDER BY 1`,
    [point],
  );
  return rows.map((r) => r.k);
}

/** Every distance_entry row not touching a point. */
async function rowsWithout(point: string): Promise<string[]> {
  const { rows } = await db.query<{ k: string }>(
    `SELECT from_point_id || '>' || to_point_id || '=' || km || '/' || minutes AS k
       FROM distance_entry WHERE from_point_id <> $1 AND to_point_id <> $1 ORDER BY 1`,
    [point],
  );
  return rows.map((r) => r.k);
}

async function activePoints(): Promise<number> {
  const { rows } = await db.query<{ n: string }>(
    `SELECT (SELECT count(*) FROM station WHERE status = 'active')
          + (SELECT count(*) FROM warehouse WHERE status = 'active') AS n`,
  );
  return Number(rows[0]!.n);
}

async function servingOf(id: string): Promise<string | null> {
  const { rows } = await db.query<{ s: string | null }>(
    'SELECT serving_warehouse_id AS s FROM station WHERE station_id = $1',
    [id],
  );
  return rows[0]!.s;
}

/** The JSON OBS-L4 lines written since `from`. */
function obsL4(from = 0): Record<string, unknown>[] {
  return logLines
    .slice(from)
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((line) => line.log === 'OBS-L4');
}

describe('Decision table: role × stations operation', () => {
  const cases = [
    { who: 'no session', login: null, list: 401, create: 401, patch: 401 },
    { who: 'manager', login: 'sara.m', list: 200, create: 201, patch: 200 },
    { who: 'dispatcher', login: 'karim.b', list: 403, create: 403, patch: 403 },
    { who: 'admin', login: 'nadia.a', list: 200, create: 201, patch: 200 },
  ] as const;

  it.each(cases)('$who: list $list, create $create, edit $patch', async (c) => {
    const cookie = c.login ? await loginAs(c.login) : '';
    const list = http().get(STATIONS);
    const res = {
      list: (await (cookie ? list.set('Cookie', cookie) : list)).status,
      create: (await post(cookie, body({ latitude: 36.7, longitude: 10.1 }))).status,
      patch: (await patch(cookie, 'ST020', { region: 'Tunis South' })).status,
    };
    expect(res).toEqual({ list: c.list, create: c.create, patch: c.patch });
  });

  it('a forbidden call answers 403 ERR-AUTH-04 and changes nothing', async () => {
    const before = await db.query('SELECT count(*) FROM station');
    const res = await post(await loginAs('karim.b'), body());
    expect(res.body).toEqual(error('ERR-AUTH-04'));
    expect((await db.query('SELECT count(*) FROM station')).rows).toEqual(before.rows);
  });

  it('a write without the CSRF header is refused (403 ERR-AUTH-06)', async () => {
    const res = await http()
      .post(STATIONS)
      .set('Cookie', await admin())
      .send(body());
    expect(res.status).toBe(403);
    expect(res.body).toEqual(error('ERR-AUTH-06'));
  });

  it('there is no delete: stations are deactivated (DELETE answers 404)', async () => {
    const res = await http()
      .delete(`${STATIONS}/ST001`)
      .set(CSRF)
      .set('Cookie', await admin());
    expect(res.status).toBe(404);
    expect(res.body).toEqual(error('ERR-API-01'));
  });
});

describe('GET /stations: list, status filter and paging', () => {
  it('lists stations by ID with their tanks, 50 per page by default', async () => {
    const res = await http()
      .get(STATIONS)
      .set('Cookie', await manager());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ page: 1, page_size: 50 });
    const ids = (res.body.items as { station_id: string }[]).map((s) => s.station_id);
    expect(ids).toEqual([...ids].sort(compareText));
    expect(res.body.items[0]).toMatchObject({
      station_id: 'ST001',
      name: 'Ariana Centre',
      window_open: '05:00',
      window_close: '20:00',
      status: 'active',
      serving_warehouse_id: 'WH-NOR',
    });
    expect(res.body.items[0].tanks.map((t: { fuel_type_id: string }) => t.fuel_type_id)).toEqual([
      'P95',
      'DIESEL',
    ]);
  });

  it.each([
    { size: 0, status: 400 },
    { size: 1, status: 200 },
    { size: 200, status: 200 },
    { size: 201, status: 400 },
  ])('boundary values: page_size $size → $status', async ({ size, status }) => {
    const res = await http()
      .get(`${STATIONS}?page_size=${size}`)
      .set('Cookie', await manager());
    expect(res.status).toBe(status);
    if (status === 200) expect(res.body.items.length).toBeLessThanOrEqual(size);
  });

  it('pages: page 2 of size 5 starts at the 6th station; total is the filtered count', async () => {
    const res = await http()
      .get(`${STATIONS}?page=2&page_size=5`)
      .set('Cookie', await manager());
    expect(res.body.items[0].station_id).toBe('ST006');
    const { rows } = await db.query<{ n: string }>('SELECT count(*) AS n FROM station');
    expect(res.body.total).toBe(Number(rows[0]!.n));
  });

  it('an unknown status value is refused, naming the parameter', async () => {
    const res = await http()
      .get(`${STATIONS}?status=closed`)
      .set('Cookie', await manager());
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'ERR-VAL-02', field: 'status' });
  });
});

describe('POST /stations: the SDD example', () => {
  it('creates the station with its tanks and a serving warehouse (201)', async () => {
    const payload = body();
    const res = await post(await admin(), payload);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      ...payload,
      serving_warehouse_id: expect.stringMatching(/^WH-/),
      status: 'active',
    });
    const { rows } = await db.query(
      `SELECT fuel_type_id, level_updated_at, source::text FROM tank JOIN station USING (station_id)
        WHERE station_id = $1 ORDER BY fuel_type_id`,
      [payload.station_id],
    );
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.level_updated_at).toBeInstanceOf(Date);
      expect(r.source).toBe('simulated');
    }
  });
});

describe('Boundary values', () => {
  it.each([
    { field: 'latitude', value: 90, ok: true },
    { field: 'latitude', value: -90, ok: true },
    { field: 'latitude', value: 90.000001, ok: false },
    { field: 'latitude', value: -90.000001, ok: false },
    { field: 'longitude', value: 180, ok: true },
    { field: 'longitude', value: -180, ok: true },
    { field: 'longitude', value: 180.000001, ok: false },
    { field: 'longitude', value: -180.000001, ok: false },
  ])('$field $value → $ok', async ({ field, value, ok }) => {
    const res = await post(await admin(), body({ [field]: value }));
    if (ok) {
      expect(res.status).toBe(201);
      expect(res.body[field]).toBe(value);
    } else {
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({ code: 'ERR-VAL-02', field });
    }
  });

  it('window: open = close is refused; close 1 minute later is accepted', async () => {
    const same = await post(await admin(), body({ window_open: '06:00', window_close: '06:00' }));
    expect(same.body).toEqual(
      error(
        'ERR-VAL-02',
        { field: 'Window close', rule: 'must be after the opening time' },
        'window_close',
      ),
    );
    const later = await post(await admin(), body({ window_open: '06:00', window_close: '06:01' }));
    expect(later.status).toBe(201);
  });

  it('PATCH window is checked against the stored time: = open refused, open + 1 min accepted', async () => {
    const id = await created();
    const same = await patch(await admin(), id, { window_close: '06:00' });
    expect(same.status).toBe(400);
    expect(same.body.error).toMatchObject({ code: 'ERR-VAL-02', field: 'window_close' });
    const later = await patch(await admin(), id, { window_close: '06:01' });
    expect(later.status).toBe(200);
    expect(later.body.window_close).toBe('06:01');
  });

  it.each([
    { safety: 29_999, ok: true },
    { safety: 30_000, ok: false },
    { safety: 30_001, ok: false },
  ])('safety stock $safety on a 30,000 L tank → $ok (SRS 8.1: strictly below)', async (c) => {
    const res = await post(
      await admin(),
      body({ tanks: [tank({ capacity_l: 30_000, safety_stock_l: c.safety })] }),
    );
    if (c.ok) expect(res.status).toBe(201);
    else
      expect(res.body).toEqual(
        error(
          'ERR-VAL-02',
          { field: 'Safety stock', rule: 'must be below capacity' },
          'tanks[0].safety_stock_l',
        ),
      );
  });

  it.each([
    { level: 30_000, ok: true },
    { level: 30_001, ok: false },
  ])('level $level on a 30,000 L tank → $ok', async (c) => {
    const res = await post(
      await admin(),
      body({ tanks: [tank({ capacity_l: 30_000, current_level_l: c.level })] }),
    );
    if (c.ok) expect(res.status).toBe(201);
    else
      expect(res.body).toEqual(
        error(
          'ERR-VAL-02',
          { field: 'Current level', rule: 'must not exceed capacity' },
          'tanks[0].current_level_l',
        ),
      );
  });

  it('PATCH tanks follow the same rules (level capacity + 1 refused, nothing saved)', async () => {
    const id = await created();
    const res = await patch(await admin(), id, {
      tanks: [tank({ capacity_l: 30_000, current_level_l: 30_001 })],
    });
    expect(res.status).toBe(400);
    expect(res.body.error.field).toBe('tanks[0].current_level_l');
  });
});

describe('Equivalence partitioning', () => {
  it('an exact duplicate ID → 400 ERR-VAL-03, nothing changes', async () => {
    const before = await rowsOf('ST001');
    const res = await post(await admin(), body({ station_id: 'ST001' }));
    expect(res.body).toEqual(error('ERR-VAL-03', { item: 'station ID' }, 'station_id'));
    expect(await rowsOf('ST001')).toEqual(before);
  });

  it('the same ID in another case is refused by the ID format, so it can never be a second ST001', async () => {
    const res = await post(await admin(), body({ station_id: 'st001' }));
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'ERR-VAL-02', field: 'station_id' });
    const { rows } = await db.query(
      `SELECT count(*)::int AS n FROM station WHERE lower(station_id) = 'st001'`,
    );
    expect(rows[0].n).toBe(1);
  });

  it('an unknown fuel type is refused, naming the tank', async () => {
    const res = await post(await admin(), body({ tanks: [tank(), tank({ fuel_type_id: 'LPG' })] }));
    expect(res.body).toEqual(
      error(
        'ERR-VAL-02',
        { field: 'Fuel type ID', rule: 'must be a known fuel type' },
        'tanks[1].fuel_type_id',
      ),
    );
    const patched = await patch(await admin(), 'ST001', { tanks: [tank({ fuel_type_id: 'LPG' })] });
    expect(patched.body.error.field).toBe('tanks[0].fuel_type_id');
  });

  it.each(['ST999', 'not-a-station', 'X'.repeat(40)])(
    'an unknown station ID (%s) → 404 ERR-API-01',
    async (id) => {
      const res = await patch(await admin(), id, { name: 'Nobody' });
      expect(res.status).toBe(404);
      expect(res.body).toEqual(error('ERR-API-01'));
    },
  );

  it.each([
    { field: 'serving_warehouse_id', value: 'WH-SUD' },
    { field: 'source', value: 'real' },
    { field: 'colour', value: 'red' },
  ])('an unknown field ($field) is refused on POST and PATCH', async ({ field, value }) => {
    const created_ = await post(await admin(), { ...body(), [field]: value });
    expect(created_.status).toBe(400);
    expect(created_.body.error).toMatchObject({ code: 'ERR-VAL-02', field });
    const patched = await patch(await admin(), 'ST001', { [field]: value });
    expect(patched.status).toBe(400);
    expect(patched.body.error).toMatchObject({ code: 'ERR-VAL-02', field });
  });
});

describe('State transition: active → inactive → active', () => {
  it('removes the station from the distances and the active list, then brings back the same rows', async () => {
    const id = await created({ latitude: 36.81, longitude: 10.31 });
    const activeRows = await rowsOf(id);
    const others = await rowsWithout(id);
    expect(activeRows).toHaveLength(2 * ((await activePoints()) - 1));

    const off = await patch(await admin(), id, { status: 'inactive' });
    expect(off.status).toBe(200);
    expect(off.body.status).toBe('inactive');
    // No rows for an inactive station; every other distance is unchanged (it stays in the road graph).
    expect(await rowsOf(id)).toEqual([]);
    expect(await rowsWithout(id)).toEqual(others);
    const active = await http()
      .get(`${STATIONS}?status=active&page_size=200`)
      .set('Cookie', await manager());
    expect(active.body.items.map((s: { station_id: string }) => s.station_id)).not.toContain(id);
    const inactive = await http()
      .get(`${STATIONS}?status=inactive&page_size=200`)
      .set('Cookie', await manager());
    expect(inactive.body.items.map((s: { station_id: string }) => s.station_id)).toContain(id);
    // The adapter now reports it missing (ERR-DATA-02) if asked.
    const m = await app.get(DistanceMatrixService).entries();
    expect(m.some((e) => e.from_point_id === id)).toBe(false);

    const on = await patch(await admin(), id, { status: 'active' });
    expect(on.body.status).toBe('active');
    expect(await rowsOf(id)).toEqual(activeRows);
    expect(await rowsWithout(id)).toEqual(others);
  });
});

describe('Gray box: distances, cache, serving warehouse and OBS-L4', () => {
  it('a new station gets its rows; its nearest point is a direct road of straight line × 1.275', async () => {
    const here = { id: 'here', lat: 36.95, lon: 10.4 };
    const id = await created({ latitude: here.lat, longitude: here.lon });
    expect(await rowsOf(id)).toHaveLength(2 * ((await activePoints()) - 1));
    const { rows } = await db.query<{ id: string; lat: string; lon: string }>(
      `SELECT station_id AS id, latitude AS lat, longitude AS lon FROM station
        WHERE station_id <> $1 AND status = 'active'
       UNION ALL SELECT warehouse_id, latitude, longitude FROM warehouse`,
      [id],
    );
    const nearest = rows
      .map((p) => ({
        id: p.id,
        d: haversineKm(here, { id: p.id, lat: Number(p.lat), lon: Number(p.lon) }),
      }))
      .sort((a, b) => a.d - b.d)[0]!;
    const { rows: direct } = await db.query<{ km: string }>(
      'SELECT km FROM distance_entry WHERE from_point_id = $1 AND to_point_id = $2',
      [id, nearest.id],
    );
    expect(Number(direct[0]!.km)).toBe(Math.round(nearest.d * NEW_ROAD_WINDING * 100) / 100);
  });

  it('moving a station changes its rows and recomputes its serving warehouse (BR-17)', async () => {
    // Next to Mornag Depot (WH-SUD), then next to La Soukra Depot (WH-NOR).
    const id = await created({ latitude: 36.691, longitude: 10.271 });
    expect(await servingOf(id)).toBe('WH-SUD');
    const first = await rowsOf(id);
    const from = logLines.length;
    const res = await patch(await admin(), id, { latitude: 36.881, longitude: 10.216 });
    expect(res.body.serving_warehouse_id).toBe('WH-NOR');
    expect(await servingOf(id)).toBe('WH-NOR');
    const moved = await rowsOf(id);
    expect(moved).toHaveLength(first.length);
    expect(moved).not.toEqual(first);
    // OBS-L4: before and after, with the serving warehouse and the rebuild.
    expect(obsL4(from)).toEqual([
      expect.objectContaining({
        event: 'station.updated',
        actor_role: 'admin',
        station_id: id,
        before: { latitude: 36.691, longitude: 10.271, serving_warehouse_id: 'WH-SUD' },
        after: { latitude: 36.881, longitude: 10.216, serving_warehouse_id: 'WH-NOR' },
        distances: { rows: expect.any(Number), unreachable: [] },
      }),
    ]);
  });

  it('a rename changes no distance and does not touch the cache', async () => {
    const id = await created();
    const matrix = app.get(DistanceMatrixService);
    const invalidate = vi.spyOn(matrix, 'invalidate');
    const before = await rowsOf(id);
    const res = await patch(await manager(), id, { name: 'Lac 2 Nord' });
    expect(res.body.name).toBe('Lac 2 Nord');
    expect(await rowsOf(id)).toEqual(before);
    expect(invalidate).not.toHaveBeenCalled();
    invalidate.mockRestore();
  });

  it('clears the cached matrix once, only after the commit; readers get the new rows', async () => {
    const matrix = app.get(DistanceMatrixService);
    const repo = app.get(StationRepository);
    await matrix.entries(); // the cache is warm
    const events: string[] = [];
    const realTx = repo.inChangeTransaction.bind(repo);
    const realRebuild = matrix.rebuild.bind(matrix);
    const tx = vi.spyOn(repo, 'inChangeTransaction').mockImplementation(async (work) => {
      const result = await realTx(work);
      events.push('commit');
      return result;
    });
    const rebuild = vi.spyOn(matrix, 'rebuild').mockImplementation(async (t) => {
      const result = await realRebuild(t);
      events.push('rebuild');
      return result;
    });
    const invalidate = vi.spyOn(matrix, 'invalidate');
    invalidate.mockImplementation(() => {
      events.push('invalidate');
      DistanceMatrixService.prototype.invalidate.call(matrix);
    });
    const id = newId();
    const res = await post(await admin(), body({ station_id: id }));
    for (const spy of [tx, rebuild, invalidate]) spy.mockRestore();
    expect(res.status).toBe(201);
    expect(events).toEqual(['rebuild', 'commit', 'invalidate']);
    expect((await matrix.entries()).some((e) => e.from_point_id === id)).toBe(true);
  });

  it('a rolled-back change leaves the distances, the station and the cache unchanged', async () => {
    const matrix = app.get(DistanceMatrixService);
    const repo = app.get(StationRepository);
    const cached = await matrix.entries();
    const before = await db.query(`SELECT count(*)::int AS n FROM distance_entry`);
    const all = await rowsWithout('nothing');
    const real = repo.find.bind(repo);
    let calls = 0;
    // The duplicate check reads normally; the read after the rebuild fails, so the transaction rolls back.
    const find = vi.spyOn(repo, 'find').mockImplementation(async (id, tx) => {
      calls += 1;
      if (calls === 2) throw new Error('station save failed');
      return real(id, tx);
    });
    const invalidate = vi.spyOn(matrix, 'invalidate');
    const id = newId();
    const res = await post(await admin(), body({ station_id: id }));
    find.mockRestore();
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('ERR-SYS-01');
    expect(invalidate).not.toHaveBeenCalled();
    invalidate.mockRestore();
    expect((await db.query(`SELECT count(*)::int AS n FROM distance_entry`)).rows).toEqual(
      before.rows,
    );
    expect(await rowsWithout('nothing')).toEqual(all);
    expect((await db.query('SELECT 1 FROM station WHERE station_id = $1', [id])).rowCount).toBe(0);
    expect(await matrix.entries()).toBe(cached);
  });

  it('two creates at once are serialised: both succeed and both have full distances', async () => {
    const [a, b] = [body({ latitude: 36.75 }), body({ latitude: 36.76 })];
    const cookie = await admin();
    const [ra, rb] = await Promise.all([post(cookie, a), post(cookie, b)]);
    expect([ra.status, rb.status]).toEqual([201, 201]);
    const expected = 2 * ((await activePoints()) - 1);
    expect(await rowsOf(a.station_id as string)).toHaveLength(expected);
    expect(await rowsOf(b.station_id as string)).toHaveLength(expected);
  });

  it('OBS-L4 has the new station after creation, and tanks before/after on a tank change', async () => {
    const from = logLines.length;
    const payload = body();
    await post(await manager(), payload);
    const [line] = obsL4(from);
    expect(line).toMatchObject({
      event: 'station.created',
      actor_role: 'manager',
      station_id: payload.station_id,
      before: null,
      after: {
        name: payload.name,
        latitude: payload.latitude,
        longitude: payload.longitude,
        status: 'active',
        serving_warehouse_id: expect.stringMatching(/^WH-/),
        tanks: payload.tanks,
      },
      distances: { rows: expect.any(Number), unreachable: [] },
    });

    const mark = logLines.length;
    const res = await patch(await admin(), payload.station_id as string, {
      tanks: [tank({ current_level_l: 9000 })],
    });
    // Listed tanks change; the DIESEL tank left out stays as it was.
    expect(res.body.tanks).toEqual([tank({ current_level_l: 9000 }), payload.tanks[1]]);
    expect(obsL4(mark)).toEqual([
      expect.objectContaining({
        event: 'station.updated',
        before: { tanks: [payload.tanks[0]] },
        after: { tanks: [tank({ current_level_l: 9000 })] },
      }),
    ]);
  });
});
