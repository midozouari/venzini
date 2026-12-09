// P4-T2 API-07 PUT /resources/{day} through HTTP, the real Nest app and PostgreSQL (SDD 5.6.3, 6.1.1,
// TBL-11 to TBL-14, SEQ-07; SRS FR-04, FR-07 to FR-12, NFR-26; TC-FR-07 to TC-FR-09, TC-FR-11):
// - decision table: no session, manager, dispatcher, admin → 401, 403, 200, 403;
// - equivalence partitioning: a bad day, a bad body, unknown / inactive / duplicate IDs, nothing changed;
// - boundary values of stock_l: -1 | 0, 1 | 2,147,483,647 | 2,147,483,648 (400, never a 500), 1.5;
// - gray box: the new version is latest + 1 with a new ID, saved by the dispatcher at the fixed clock
//   time, a full copy of the rows (left-out rows keep the latest values; on a first save: unavailable,
//   0 L), the earlier version untouched; API-06 then reads it; WARN-RES-01 never blocks; a version whose
//   last row the database refuses leaves no row behind (one transaction).
import type { NestExpressApplication } from '@nestjs/platform-express';
import { CSRF_HEADER, CSRF_VALUE, SaveResourcesResponse } from '@venzini/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seed } from '../../prisma/seed-core';
import { ResourceRepository } from '../../src/resources/resource.repository';
import { FixedClock } from '../../src/testing/fixed-clock';
import { ACCOUNTS, DEMO_PASSWORD } from '../support/route-cases';
import { createTestApp, resetRateLimits, TestSchema } from '../support/test-app';

const RESOURCES = '/api/v1/resources';
const NOW = '2026-11-02T07:00:00.000Z'; // the demo clock: 02 Nov 2026 08:00 Tunis time

const schema = new TestSchema();
const clock = new FixedClock(NOW);
let app: NestExpressApplication;
let db: Client;
const cookies = new Map<string, string>();

beforeAll(async () => {
  await schema.create();
  await seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD });
  app = await createTestApp({ schema, clock });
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

interface Body {
  tankers?: { tanker_id: string; available: boolean }[];
  drivers?: { driver_id: string; available: boolean }[];
  stock?: { warehouse_id: string; fuel_type_id: string; stock_l: number }[];
}

/** Sends a body as it is (for shape errors). */
async function send(day: string, body: object, role: keyof typeof ACCOUNTS = 'dispatcher') {
  return http()
    .put(`${RESOURCES}/${day}`)
    .set(CSRF_HEADER, CSRF_VALUE)
    .set('Cookie', await loginAs(role))
    .send(body);
}

/** Sends a save; lists left out are sent empty. */
async function save(day: string, body: Body, role: keyof typeof ACCOUNTS = 'dispatcher') {
  return send(day, { tankers: [], drivers: [], stock: [], ...body }, role);
}

async function versions(day: string) {
  const r = await db.query<{
    resource_version_id: string;
    version_no: number;
    saved_at: Date;
    login: string;
  }>(
    `SELECT v.resource_version_id, v.version_no, v.saved_at, u.login
       FROM resource_version v JOIN app_user u ON u.id = v.saved_by
      WHERE v.delivery_day = $1 ORDER BY v.version_no`,
    [day],
  );
  return r.rows;
}

/** The rows of one version, sorted, as plain values. */
async function rowsOf(versionId: string) {
  const [tankers, drivers, stock] = [
    await db.query(
      `SELECT tanker_id, available FROM tanker_availability WHERE resource_version_id = $1 ORDER BY tanker_id`,
      [versionId],
    ),
    await db.query(
      `SELECT driver_id, available FROM driver_availability WHERE resource_version_id = $1 ORDER BY driver_id`,
      [versionId],
    ),
    await db.query(
      `SELECT warehouse_id, fuel_type_id, stock_l FROM warehouse_stock
        WHERE resource_version_id = $1 ORDER BY warehouse_id, fuel_type_id`,
      [versionId],
    ),
  ];
  return { tankers: tankers.rows, drivers: drivers.rows, stock: stock.rows };
}

function expectError(res: request.Response, status: number, code: string, field?: string) {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  expect(res.body.error.code).toBe(code);
  if (field !== undefined) expect(res.body.error.field).toBe(field);
}

describe('API-07 roles (FR-04, SDD 6.1.1: the dispatcher only)', () => {
  const body = { stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: 1 }] };

  it('refuses a request without a session: 401 ERR-AUTH-05', async () => {
    const res = await http()
      .put(`${RESOURCES}/2026-11-22`)
      .set(CSRF_HEADER, CSRF_VALUE)
      .send({ tankers: [], drivers: [], ...body });
    expectError(res, 401, 'ERR-AUTH-05');
  });

  it.each(['manager', 'admin'] as const)('refuses the %s: 403 ERR-AUTH-04 (D-05)', async (role) => {
    expectError(await save('2026-11-22', body, role), 403, 'ERR-AUTH-04');
    expect(await versions('2026-11-22')).toEqual([]);
  });
});

describe('API-07 request checks (400, nothing written)', () => {
  const DAY = '2026-11-23';

  it.each(['2026-11-31', '2026-02-29', '03-11-2026'])(
    'refuses the day %s on field day',
    async (day) => {
      expectError(await save(day, {}), 400, 'ERR-VAL-02', 'day');
    },
  );

  const empty = { tankers: [], drivers: [], stock: [] };
  it.each([
    ['a missing list', { tankers: [], drivers: [] }, 'ERR-VAL-01', 'stock'],
    [
      'an empty tanker ID',
      { ...empty, tankers: [{ tanker_id: '', available: true }] },
      'ERR-VAL-01',
      'tankers[0].tanker_id',
    ],
    [
      'available that is not true/false',
      { ...empty, drivers: [{ driver_id: 'D-01', available: 'yes' }] },
      'ERR-VAL-02',
      'drivers[0].available',
    ],
    [
      'an unknown key',
      { ...empty, tankers: [{ tanker_id: 'T-01', available: true, capacity_l: 1 }] },
      'ERR-VAL-02',
      'tankers[0].capacity_l',
    ],
  ])('refuses %s', async (_, body, code, field) => {
    expectError(await send(DAY, body), 400, code, field);
    expect(await versions(DAY)).toEqual([]);
  });

  it.each([
    [
      'an unknown tanker',
      { tankers: [{ tanker_id: 'T-99', available: true }] },
      'tankers[0].tanker_id',
      'must be an active tanker',
    ],
    [
      'an unknown driver',
      { drivers: [{ driver_id: 'D-99', available: true }] },
      'drivers[0].driver_id',
      'must be an active driver',
    ],
    [
      'an unknown warehouse',
      { stock: [{ warehouse_id: 'WH-XXX', fuel_type_id: 'P95', stock_l: 1 }] },
      'stock[0].warehouse_id',
      'must be an active warehouse',
    ],
    [
      'an unknown fuel type',
      { stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'LPG', stock_l: 1 }] },
      'stock[0].fuel_type_id',
      'must be a fuel type',
    ],
    [
      'a duplicate tanker',
      {
        tankers: [
          { tanker_id: 'T-01', available: true },
          { tanker_id: 'T-01', available: false },
        ],
      },
      'tankers[1].tanker_id',
      'must appear only once',
    ],
    [
      'a duplicate warehouse + fuel pair',
      {
        stock: [
          { warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: 1 },
          { warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: 2 },
        ],
      },
      'stock[1].warehouse_id',
      'must appear only once',
    ],
  ])('refuses %s: 400 ERR-VAL-02 naming the row', async (_, body, field, rule) => {
    const res = await save(DAY, body);
    expectError(res, 400, 'ERR-VAL-02', field);
    expect(res.body.error.message).toContain(rule);
    expect(await versions(DAY)).toEqual([]);
  });

  it('refuses an inactive tanker', async () => {
    await db.query(`UPDATE tanker SET status = 'inactive' WHERE tanker_id = 'T-04'`);
    try {
      const res = await save(DAY, { tankers: [{ tanker_id: 'T-04', available: true }] });
      expectError(res, 400, 'ERR-VAL-02', 'tankers[0].tanker_id');
    } finally {
      await db.query(`UPDATE tanker SET status = 'active' WHERE tanker_id = 'T-04'`);
    }
    expect(await versions(DAY)).toEqual([]);
  });
});

describe('API-07 stock boundary values (FR-09; column limit)', () => {
  const DAY = '2026-11-24';
  const stock = (stock_l: number) => ({
    stock: [{ warehouse_id: 'WH-NOR', fuel_type_id: 'DIESEL', stock_l }],
  });

  it.each([
    [-1, 'must be 0 or more'],
    [1.5, 'must be a whole number'],
    [2_147_483_648, 'must be 2,147,483,647 or less'],
  ])('refuses %s: 400 ERR-VAL-02 (%s), never a 500', async (value, rule) => {
    const res = await save(DAY, stock(value));
    expectError(res, 400, 'ERR-VAL-02', 'stock[0].stock_l');
    expect(res.body.error.message).toBe(`Stock: ${rule}`);
  });

  it.each([0, 1, 2_147_483_647])('accepts %s and stores it', async (value) => {
    // 0 on the first save: accepted (always); 1 and the maximum: each a change.
    const res = await save(DAY, stock(value));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const stored = await db.query<{ stock_l: number }>(
      `SELECT stock_l FROM warehouse_stock
        WHERE resource_version_id = $1 AND warehouse_id = 'WH-NOR' AND fuel_type_id = 'DIESEL'`,
      [res.body.resource_version_id],
    );
    expect(stored.rows[0]!.stock_l).toBe(value);
  });
});

describe('API-07 saves a full new version (TBL-11, FR-11, FR-12, NFR-26)', () => {
  const DAY = '2026-11-03';

  it('writes latest + 1, keeps the left-out rows, leaves version 3 untouched; API-06 reads it', async () => {
    const before = await versions(DAY);
    const previous = before.at(-1)!;
    expect(previous).toMatchObject({ resource_version_id: 'RV-0192', version_no: 3 });
    const old = await rowsOf(previous.resource_version_id);
    const t01 = old.tankers.find((t) => t.tanker_id === 'T-01')!;

    const res = await save(DAY, {
      tankers: [{ tanker_id: 'T-01', available: !t01.available }],
      stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'DIESEL', stock_l: 123456 }],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = SaveResourcesResponse.parse(res.body);
    expect(body.version_no).toBe(4);
    expect(body.resource_version_id).toMatch(/^RV-\d{4,}$/);
    expect(body.resource_version_id > 'RV-0192').toBe(true);

    const after = await versions(DAY);
    expect(after).toHaveLength(before.length + 1);
    expect(after.at(-1)).toEqual({
      resource_version_id: body.resource_version_id,
      version_no: 4,
      saved_at: new Date(NOW),
      login: 'karim.b',
    });

    const fresh = await rowsOf(body.resource_version_id);
    expect(fresh.tankers).toEqual(
      old.tankers.map((t) => (t.tanker_id === 'T-01' ? { ...t, available: !t01.available } : t)),
    );
    expect(fresh.drivers).toEqual(old.drivers);
    expect(fresh.stock).toEqual(
      old.stock.map((s) =>
        s.warehouse_id === 'WH-RIV' && s.fuel_type_id === 'DIESEL' ? { ...s, stock_l: 123456 } : s,
      ),
    );
    expect(await rowsOf('RV-0192')).toEqual(old);

    const read = await http()
      .get(`${RESOURCES}/${DAY}`)
      .set('Cookie', await loginAs('manager'));
    expect(read.body).toMatchObject({
      resource_version_id: body.resource_version_id,
      version_no: 4,
      updated_by: { full_name: 'Karim B.' },
      updated_at: NOW,
    });
  });

  it('refuses a save that changes nothing: 400 ERR-VAL-02, no version 5', async () => {
    const current = await rowsOf((await versions(DAY)).at(-1)!.resource_version_id);
    const res = await save(DAY, { drivers: current.drivers });
    expectError(res, 400, 'ERR-VAL-02');
    expect(res.body.error.message).toBe('Resources: change at least one value before saving');
    expect(res.body.error.field).toBeUndefined();
    expect((await versions(DAY)).at(-1)!.version_no).toBe(4);
  });

  it('first save of a day: version 1, left-out tankers and drivers unavailable, stock 0 L', async () => {
    const day = '2026-11-25';
    const res = await save(day, {
      tankers: [{ tanker_id: 'T-02', available: true }],
      drivers: [{ driver_id: 'D-03', available: true }],
      stock: [{ warehouse_id: 'WH-SUD', fuel_type_id: 'P95', stock_l: 90000 }],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.version_no).toBe(1);

    const rows = await rowsOf(res.body.resource_version_id);
    const active = async (table: string, id: string) =>
      (
        await db.query(`SELECT ${id} FROM ${table} WHERE status = 'active' ORDER BY ${id}`)
      ).rows.map((r) => r[id] as string);
    expect(rows.tankers.map((t) => t.tanker_id)).toEqual(await active('tanker', 'tanker_id'));
    expect(rows.tankers.filter((t) => t.available).map((t) => t.tanker_id)).toEqual(['T-02']);
    expect(rows.drivers.map((d) => d.driver_id)).toEqual(await active('driver', 'driver_id'));
    expect(rows.drivers.filter((d) => d.available).map((d) => d.driver_id)).toEqual(['D-03']);
    const warehouses = await active('warehouse', 'warehouse_id');
    const fuels = (await db.query(`SELECT fuel_type_id FROM fuel_type`)).rows;
    expect(rows.stock).toHaveLength(warehouses.length * fuels.length);
    expect(rows.stock.filter((s) => s.stock_l !== 0)).toEqual([
      { warehouse_id: 'WH-SUD', fuel_type_id: 'P95', stock_l: 90000 },
    ]);
  });

  it('first save with empty lists is accepted: version 1, all unavailable, all 0 L', async () => {
    const res = await save('2026-11-26', {});
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ version_no: 1, warnings: [] });
    const rows = await rowsOf(res.body.resource_version_id);
    expect(rows.tankers.every((t) => !t.available)).toBe(true);
    expect(rows.drivers.every((d) => !d.available)).toBe(true);
    expect(rows.stock.every((s) => s.stock_l === 0)).toBe(true);
  });
});

describe('API-07 WARN-RES-01 (FR-07: a warning, never a block)', () => {
  async function departed() {
    const r = await db.query<{ tanker_id: string; route_id: string }>(
      `SELECT r.tanker_id, r.route_id FROM route r JOIN plan p USING (plan_id)
        WHERE r.trip_status = 'departed' AND p.delivery_day < '2026-11-03'`,
    );
    expect(r.rows).toHaveLength(1);
    return r.rows[0]!;
  }

  it('warns when the tanker of an older departed trip is marked available; the version is written', async () => {
    const trip = await departed();
    const res = await save('2026-11-27', {
      tankers: [{ tanker_id: trip.tanker_id, available: true }],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.warnings).toEqual([
      {
        code: 'WARN-RES-01',
        tanker_id: trip.tanker_id,
        route_id: trip.route_id,
        message: `Tanker ${trip.tanker_id} has not returned from trip ${trip.route_id}. Check before marking it available.`,
      },
    ]);
    expect(await versions('2026-11-27')).toHaveLength(1);
  });

  it('does not warn when that tanker stays unavailable', async () => {
    const trip = await departed();
    const res = await save('2026-11-28', {
      tankers: [
        { tanker_id: trip.tanker_id, available: false },
        { tanker_id: trip.tanker_id === 'T-01' ? 'T-02' : 'T-01', available: true },
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.warnings).toEqual([]);
  });

  it('does not count a departed trip of a later day (only earlier days count)', async () => {
    // The departed trip is on 01 Nov; on 15 Jan 2026 (no resources yet: seeded past days are
    // locked) it is a trip of a later day.
    const trip = await departed();
    const day = '2026-01-15';
    expect(await versions(day)).toEqual([]);
    const res = await save(day, { tankers: [{ tanker_id: trip.tanker_id, available: true }] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.warnings).toEqual([]);
  });
});

describe('API-07 one transaction (NFR-26): a refused row leaves nothing behind', () => {
  it('rolls back the version and every row when the database refuses the last stock row', async () => {
    const day = '2026-11-29';
    const repo = app.get(ResourceRepository);
    const user = await db.query<{ id: string }>(`SELECT id FROM app_user WHERE login = 'karim.b'`);
    const count = async () =>
      (
        await db.query<{ n: string }>(
          `SELECT (SELECT count(*) FROM resource_version) + (SELECT count(*) FROM tanker_availability)
                + (SELECT count(*) FROM driver_availability) + (SELECT count(*) FROM warehouse_stock) AS n`,
        )
      ).rows[0]!.n;
    const before = await count();

    await expect(
      repo.transaction((tx) =>
        repo.createVersion(tx, {
          delivery_day: day,
          version_no: 1,
          saved_by: user.rows[0]!.id,
          saved_at: new Date(NOW),
          tankers: [{ tanker_id: 'T-01', available: true }],
          drivers: [{ driver_id: 'D-01', available: true }],
          stock: [
            { warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: 1000 },
            { warehouse_id: 'WH-RIV', fuel_type_id: 'DIESEL', stock_l: -1 }, // CHECK stock_l >= 0
          ],
        }),
      ),
    ).rejects.toThrow();

    expect(await versions(day)).toEqual([]);
    expect(await count()).toBe(before);
  });
});
