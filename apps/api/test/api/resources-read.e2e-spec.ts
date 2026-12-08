// P4-T1 API-06 GET /resources/{day} through HTTP, the real Nest app and PostgreSQL (SDD 5.6.3, 6.1.1,
// TBL-11 to TBL-14; SRS FR-04, FR-07 to FR-09, FR-12, FR-13; TC-FR-07 to TC-FR-09, TC-FR-13):
// - decision table: no session, manager, dispatcher, admin → 401, 200, 200, 403;
// - equivalence partitioning: a day with resources (unlocked, locked), a day without, a day that is not a
//   date; boundary values: 30 Nov (real) / 31 Nov (not real), 29 Feb 2028 / 29 Feb 2026;
// - gray box: the latest version is read (a version written in SQL replaces the previous one), its rows
//   are the stored rows, "last updated by" is the saver, open_trip is the departed trip of an earlier day
//   only, and the response matches the contract.
import type { NestExpressApplication } from '@nestjs/platform-express';
import { CSRF_HEADER, CSRF_VALUE, Resources } from '@venzini/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seed } from '../../prisma/seed-core';
import { ACCOUNTS, DEMO_PASSWORD } from '../support/route-cases';
import { createTestApp, resetRateLimits, TestSchema } from '../support/test-app';

const RESOURCES = '/api/v1/resources';

const schema = new TestSchema();
let app: NestExpressApplication;
let db: Client;
const cookies = new Map<string, string>();

beforeAll(async () => {
  await schema.create();
  await seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD });
  app = await createTestApp({ schema });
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

async function read(day: string, role: keyof typeof ACCOUNTS = 'dispatcher') {
  return http()
    .get(`${RESOURCES}/${day}`)
    .set('Cookie', await loginAs(role));
}

describe('API-06 roles (FR-04, SDD 6.1.1)', () => {
  it('refuses a request without a session: 401 ERR-AUTH-05', async () => {
    const res = await http().get(`${RESOURCES}/2026-11-03`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('ERR-AUTH-05');
  });

  it.each(['dispatcher', 'manager'] as const)('lets the %s read: 200', async (role) => {
    const res = await read('2026-11-03', role);
    expect(res.status).toBe(200);
  });

  it('refuses the admin: 403 ERR-AUTH-04', async () => {
    const res = await read('2026-11-03', 'admin');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ERR-AUTH-04');
  });
});

describe('API-06 the day', () => {
  it.each(['2026-11-31', '2026-02-29', '2026-13-01', '2026-11-3', 'tomorrow'])(
    'refuses %j: 400 ERR-VAL-02 naming day',
    async (day) => {
      const res = await read(day);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({ code: 'ERR-VAL-02', field: 'day' });
    },
  );

  it.each(['2026-11-30', '2028-02-29'])(
    'gives 404 ERR-API-01 for %s, a real day without resources (FR-13)',
    async (day) => {
      const res = await read(day);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('ERR-API-01');
    },
  );
});

describe('API-06 the resources of a day (gray box)', () => {
  it("gives 03 Nov's latest version, unlocked, with the saver (FR-12, FR-13)", async () => {
    const res = await read('2026-11-03');
    expect(res.status).toBe(200);
    expect(() => Resources.parse(res.body)).not.toThrow();

    const stored = await db.query<{
      resource_version_id: string;
      version_no: number;
      saved_at: Date;
      full_name: string;
    }>(
      `SELECT rv.resource_version_id, rv.version_no, rv.saved_at, u.full_name
         FROM resource_version rv JOIN app_user u ON u.id = rv.saved_by
        WHERE rv.delivery_day = '2026-11-03' ORDER BY rv.version_no DESC LIMIT 1`,
    );
    const latest = stored.rows[0]!;
    expect(res.body).toMatchObject({
      delivery_day: '2026-11-03',
      resource_version_id: latest.resource_version_id,
      version_no: latest.version_no,
      locked: false,
      updated_by: { full_name: latest.full_name },
      updated_at: latest.saved_at.toISOString(),
    });
  });

  it('gives the stored rows of that version, joined with the master data (FR-07 to FR-09)', async () => {
    const body = (await read('2026-11-03')).body as Resources;
    const tankers = await db.query<{
      tanker_id: string;
      available: boolean;
      capacity_l: number;
      home_warehouse_id: string;
      compartments: number[];
    }>(
      `SELECT ta.tanker_id, ta.available, t.capacity_l, t.home_warehouse_id,
              array_agg(c.size_l ORDER BY c.position) AS compartments
         FROM tanker_availability ta JOIN tanker t USING (tanker_id)
         JOIN tanker_compartment c USING (tanker_id)
        WHERE ta.resource_version_id = $1
        GROUP BY ta.tanker_id, ta.available, t.capacity_l, t.home_warehouse_id
        ORDER BY ta.tanker_id`,
      [body.resource_version_id],
    );
    expect(body.tankers.map(({ open_trip: _, ...t }) => t)).toEqual(tankers.rows);

    const drivers = await db.query(
      `SELECT da.driver_id, d.full_name, d.home_warehouse_id, da.available
         FROM driver_availability da JOIN driver d USING (driver_id)
        WHERE da.resource_version_id = $1 ORDER BY da.driver_id`,
      [body.resource_version_id],
    );
    expect(body.drivers).toEqual(drivers.rows);

    const stock = await db.query(
      `SELECT ws.warehouse_id, ws.fuel_type_id, ws.stock_l
         FROM warehouse_stock ws JOIN fuel_type f USING (fuel_type_id)
        WHERE ws.resource_version_id = $1 ORDER BY ws.warehouse_id, f.display_order`,
      [body.resource_version_id],
    );
    expect(body.stock).toEqual(stock.rows);
    expect(body.stock.length).toBeGreaterThan(0);
  });

  it('shows 01 Nov as locked: its plan is decided (BR-30)', async () => {
    const res = await read('2026-11-01');
    expect(res.status).toBe(200);
    expect(res.body.locked).toBe(true);
  });

  it("marks the open trip of an earlier day on 03 Nov, never the day's own trip (WARN-RES-01)", async () => {
    const departed = await db.query<{ tanker_id: string; route_id: string; day: string }>(
      `SELECT r.tanker_id, r.route_id, to_char(p.delivery_day, 'YYYY-MM-DD') AS day
         FROM route r JOIN plan p USING (plan_id) WHERE r.trip_status = 'departed'`,
    );
    expect(departed.rows).toHaveLength(1);
    const trip = departed.rows[0]!;
    expect(trip.day).toBe('2026-11-01');

    const nov3 = (await read('2026-11-03')).body as Resources;
    expect(nov3.tankers.filter((t) => t.open_trip !== null)).toEqual([
      expect.objectContaining({
        tanker_id: trip.tanker_id,
        open_trip: { route_id: trip.route_id, delivery_day: '2026-11-01' },
      }),
    ]);

    const nov1 = (await read('2026-11-01')).body as Resources;
    expect(nov1.tankers.every((t) => t.open_trip === null)).toBe(true);
  });

  it('reads the newest version once another one is written (FR-12)', async () => {
    const day = '2026-11-20';
    const saver = await db.query<{ id: string; full_name: string }>(
      `SELECT id, full_name FROM app_user WHERE login = $1`,
      [ACCOUNTS.dispatcher],
    );
    const user = saver.rows[0]!;
    const insertVersion = async (no: number, stock: number, savedAt: string) => {
      const rv = await db.query<{ resource_version_id: string }>(
        `INSERT INTO resource_version (delivery_day, version_no, saved_by, saved_at)
         VALUES ($1, $2, $3, $4) RETURNING resource_version_id`,
        [day, no, user.id, savedAt],
      );
      const id = rv.rows[0]!.resource_version_id;
      await db.query(
        `INSERT INTO tanker_availability (resource_version_id, tanker_id, available) VALUES ($1, 'T-01', $2)`,
        [id, no === 1],
      );
      await db.query(
        `INSERT INTO driver_availability (resource_version_id, driver_id, available) VALUES ($1, 'D-01', true)`,
        [id],
      );
      await db.query(
        `INSERT INTO warehouse_stock (resource_version_id, warehouse_id, fuel_type_id, stock_l)
         VALUES ($1, 'WH-RIV', 'DIESEL', $2)`,
        [id, stock],
      );
      return id;
    };

    await insertVersion(1, 100000, '2026-11-02T09:00:00Z');
    const first = (await read(day)).body as Resources;
    expect(first).toMatchObject({
      version_no: 1,
      tankers: [{ tanker_id: 'T-01', available: true }],
    });

    const v2 = await insertVersion(2, 0, '2026-11-02T10:15:00Z');
    const second = (await read(day, 'manager')).body as Resources;
    expect(second).toMatchObject({
      resource_version_id: v2,
      version_no: 2,
      updated_by: { id: user.id, full_name: user.full_name },
      updated_at: '2026-11-02T10:15:00.000Z',
      tankers: [{ tanker_id: 'T-01', available: false }],
      stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'DIESEL', stock_l: 0 }],
    });
  });
});
