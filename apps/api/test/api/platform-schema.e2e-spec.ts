// P2-T2 platform tables (SDD 5.5.3 TBL-01 to TBL-03, TBL-11 to TBL-14; SDD 5.5.4) in a real PostgreSQL
// (venzini_test, own schema, created from the migrations). Connected as the runtime role venzini_app, as
// the API is: users and sessions, login attempts, the versioned daily resources and the BR-30 lock.
import { Client, type DatabaseError } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestSchema } from '../support/test-app';

const PLATFORM_TABLES = [
  'app_user',
  'driver_availability',
  'login_attempt',
  'resource_version',
  'session',
  'tanker_availability',
  'warehouse_stock',
];

const MANAGER_ID = '6b2adf3c-0622-4f07-9927-a04eb3a10060';
const DISPATCHER_ID = '5bcadd06-e665-45ec-98b7-475c245cb533';
const UNKNOWN_USER_ID = '00000000-0000-4000-8000-000000000000';

describe('platform tables (P2-T2, SDD 5.5)', () => {
  const schema = new TestSchema();
  let db: Client;

  /** Runs SQL and returns the PostgreSQL error it raised (fails the test if it raised none). */
  async function rejection(sql: string, params: unknown[] = []): Promise<DatabaseError> {
    try {
      await db.query(sql, params);
    } catch (error) {
      return error as DatabaseError;
    }
    throw new Error(`Expected the database to refuse: ${sql}`);
  }

  /** Saves a resource version with one row in each child table, as the dispatcher, and returns its ID. */
  async function saveVersion(day: string, versionNo: number): Promise<string> {
    const { rows } = await db.query<{ resource_version_id: string }>(
      `INSERT INTO resource_version (delivery_day, version_no, saved_by, saved_at)
       VALUES ($1, $2, $3, now()) RETURNING resource_version_id`,
      [day, versionNo, DISPATCHER_ID],
    );
    const id = rows[0]?.resource_version_id;
    if (!id) throw new Error('No resource version ID was returned');
    await db.query(
      `INSERT INTO tanker_availability (resource_version_id, tanker_id, available) VALUES ($1, 'T-T1', true);
       INSERT INTO driver_availability (resource_version_id, driver_id, available) VALUES ($1, 'D-T1', true);
       INSERT INTO warehouse_stock (resource_version_id, warehouse_id, fuel_type_id, stock_l)
         VALUES ($1, 'WH-T1', 'P95', 480000);`.replaceAll('$1', `'${id}'`),
    );
    return id;
  }

  beforeAll(async () => {
    await schema.create();
    db = new Client({ connectionString: schema.appUrl });
    await db.connect();
    // The network rows the resources point at (P2-T1), and two users, written as venzini_app.
    await db.query(`
      INSERT INTO fuel_type (fuel_type_id, name, display_order) VALUES ('P95', 'Petrol 95', 1);
      INSERT INTO warehouse (warehouse_id, name, latitude, longitude, source)
        VALUES ('WH-T1', 'Test Depot', 36.88, 10.215, 'simulated');
      INSERT INTO driver (driver_id, full_name, home_warehouse_id) VALUES ('D-T1', 'Test Driver', 'WH-T1');
      BEGIN;
      INSERT INTO tanker (tanker_id, capacity_l, consumption_l_per_km, home_warehouse_id, source)
        VALUES ('T-T1', 20000, 0.35, 'WH-T1', 'simulated');
      INSERT INTO tanker_compartment (tanker_id, position, size_l) VALUES ('T-T1', 1, 20000);
      COMMIT;
      INSERT INTO app_user (id, full_name, login, password_hash, role)
        VALUES ('${MANAGER_ID}', 'Sara M.', 'sara.m', '$argon2id$v=19$m=65536,t=3,p=4$test$test', 'manager'),
               ('${DISPATCHER_ID}', 'Karim B.', 'karim.b', '$argon2id$v=19$m=65536,t=3,p=4$test$test', 'dispatcher');
    `);
  });

  afterAll(async () => {
    await db?.end();
    await schema.drop();
  });

  it('creates the 7 platform tables next to the 11 network tables', async () => {
    const { rows } = await db.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = current_schema() AND table_name <> '_prisma_migrations' ORDER BY table_name`,
    );
    expect(rows).toHaveLength(18);
    expect(rows.map((row) => row.table_name)).toEqual(expect.arrayContaining(PLATFORM_TABLES));
  });

  describe('app_user (TBL-01)', () => {
    it('stores a password only as a hash: no other column could hold one', async () => {
      const { rows } = await db.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'app_user' ORDER BY ordinal_position`,
      );
      expect(rows.map((row) => row.column_name)).toEqual([
        'id',
        'full_name',
        'login',
        'password_hash',
        'role',
        'status',
        'locked_until',
        'created_at',
        'updated_at',
      ]);
    });

    it('fills the ID and the active status by default', async () => {
      const { rows } = await db.query(
        `INSERT INTO app_user (full_name, login, password_hash, role)
         VALUES ('Nadia A.', 'nadia.a', 'hash', 'admin') RETURNING id, status, locked_until`,
      );
      expect(rows[0].id).toMatch(/^[0-9a-f-]{36}$/);
      expect(rows[0]).toMatchObject({ status: 'active', locked_until: null });
    });

    it('keeps logins unique whatever their case', async () => {
      const error = await rejection(`INSERT INTO app_user (full_name, login, password_hash, role)
        VALUES ('Sara Copy', 'Sara.M', 'hash', 'manager')`);
      expect(error.code).toBe('23505');
      expect(error.constraint).toBe('app_user_login_lower_key');
    });

    it('accepts logins of 3 to 40 characters only', async () => {
      const short = await rejection(`INSERT INTO app_user (full_name, login, password_hash, role)
        VALUES ('Too Short', 'ab', 'hash', 'manager')`);
      expect(short.constraint).toBe('app_user_login_length_check');
      await db.query(
        `INSERT INTO app_user (full_name, login, password_hash, role) VALUES ('Long', $1, 'hash', 'manager')`,
        ['l'.repeat(40)],
      );
    });

    it('accepts only the three roles (FR-02)', async () => {
      const error = await rejection(`INSERT INTO app_user (full_name, login, password_hash, role)
        VALUES ('Driver', 'driver.x', 'hash', 'driver')`);
      expect(error.code).toBe('22P02');
    });
  });

  describe('session and login_attempt (TBL-02, TBL-03)', () => {
    it('stores a session of an existing user, with its client address', async () => {
      await db.query(`INSERT INTO session (id, user_id, last_seen_at, ip, user_agent)
        VALUES (gen_random_uuid(), '${MANAGER_ID}', now(), '192.0.2.10', 'Test browser')`);
      const error = await rejection(`INSERT INTO session (id, user_id, last_seen_at)
        VALUES (gen_random_uuid(), '${UNKNOWN_USER_ID}', now())`);
      expect(error.code).toBe('23503');
    });

    it('numbers login attempts itself, also for logins that do not exist', async () => {
      const { rows } = await db.query<{
        id: string;
      }>(`INSERT INTO login_attempt (login, user_id, success, at)
        VALUES ('sara.m', '${MANAGER_ID}', false, now()), ('nobody', NULL, false, now()) RETURNING id`);
      const [first = 0, second] = rows.map((row) => Number(row.id));
      expect(second).toBe(first + 1);
      const { rows: identity } = await db.query(
        `SELECT is_identity FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'login_attempt' AND column_name = 'id'`,
      );
      expect(identity[0].is_identity).toBe('YES');
    });
  });

  it('links parameter.changed_by to an existing user (postponed from P2-T1)', async () => {
    await db.query(`INSERT INTO parameter (key, valid_from, value, unit, changed_by)
      VALUES ('unloading_base_min', '2026-01-01', 15, 'min', '${MANAGER_ID}')`);
    const error = await rejection(`INSERT INTO parameter (key, valid_from, value, unit, changed_by)
      VALUES ('unloading_base_min', '2026-02-01', 20, 'min', '${UNKNOWN_USER_ID}')`);
    expect(error.constraint).toBe('parameter_changed_by_fkey');
  });

  describe('resource versions (TBL-11 to TBL-14)', () => {
    it('generates RV-xxxx IDs from the sequence', async () => {
      const first = await saveVersion('2026-11-05', 1);
      const second = await saveVersion('2026-11-05', 2);
      expect(first).toMatch(/^RV-\d{4}$/);
      expect(Number(second.slice(3))).toBe(Number(first.slice(3)) + 1);
    });

    it('numbers versions from 1, once per day', async () => {
      const zero =
        await rejection(`INSERT INTO resource_version (delivery_day, version_no, saved_by, saved_at)
        VALUES ('2026-11-06', 0, '${DISPATCHER_ID}', now())`);
      expect(zero.constraint).toBe('resource_version_version_no_check');
      const twice =
        await rejection(`INSERT INTO resource_version (delivery_day, version_no, saved_by, saved_at)
        VALUES ('2026-11-05', 1, '${DISPATCHER_ID}', now())`);
      expect(twice.code).toBe('23505');
    });

    it('refuses negative stock and rows pointing at unknown resources', async () => {
      const id = await saveVersion('2026-11-07', 1);
      const negative =
        await rejection(`INSERT INTO warehouse_stock (resource_version_id, warehouse_id, fuel_type_id, stock_l)
        VALUES ('${id}', 'WH-T1', 'P95', -1)`);
      expect(negative.constraint).toBe('warehouse_stock_stock_check');
      const unknownTanker =
        await rejection(`INSERT INTO tanker_availability (resource_version_id, tanker_id, available)
        VALUES ('${id}', 'T-T9', true)`);
      expect(unknownTanker.code).toBe('23503');
      const unknownVersion =
        await rejection(`INSERT INTO driver_availability (resource_version_id, driver_id, available)
        VALUES ('RV-9999', 'D-T1', true)`);
      expect(unknownVersion.code).toBe('23503');
      const unknownUser =
        await rejection(`INSERT INTO resource_version (delivery_day, version_no, saved_by, saved_at)
        VALUES ('2026-11-08', 1, '${UNKNOWN_USER_ID}', now())`);
      expect(unknownUser.code).toBe('23503');
    });
  });

  describe('BR-30: a decided day’s resources are read-only (resource_day_locked)', () => {
    const DAY = '2026-11-01';
    let older: string;
    let latest: string;

    beforeAll(async () => {
      older = await saveVersion(DAY, 1);
      latest = await saveVersion(DAY, 2);
      // The day's plan is decided: its latest version is locked (allowed while it is not yet locked).
      await db.query(
        `UPDATE resource_version SET locked = true WHERE resource_version_id = '${latest}'`,
      );
    });

    const refusals: [string, () => string][] = [
      [
        'a new version of the day',
        () => `INSERT INTO resource_version (delivery_day, version_no, saved_by, saved_at)
          VALUES ('${DAY}', 3, '${DISPATCHER_ID}', now())`,
      ],
      [
        'unlocking the latest version',
        () => `UPDATE resource_version SET locked = false WHERE resource_version_id = '${latest}'`,
      ],
      [
        'deleting the locked version',
        () => `DELETE FROM resource_version WHERE resource_version_id = '${latest}'`,
      ],
      [
        'changing an older version of the day',
        () => `UPDATE resource_version SET saved_at = now() WHERE resource_version_id = '${older}'`,
      ],
      [
        'adding stock to the locked version',
        () => `INSERT INTO warehouse_stock (resource_version_id, warehouse_id, fuel_type_id, stock_l)
          VALUES ('${latest}', 'WH-T1', 'P95', 1000) ON CONFLICT DO NOTHING`,
      ],
      [
        'changing a tanker’s availability',
        () =>
          `UPDATE tanker_availability SET available = false WHERE resource_version_id = '${latest}'`,
      ],
      [
        'deleting a driver’s availability',
        () => `DELETE FROM driver_availability WHERE resource_version_id = '${latest}'`,
      ],
      [
        'changing stock of an older version of the day',
        () => `UPDATE warehouse_stock SET stock_l = 1 WHERE resource_version_id = '${older}'`,
      ],
    ];

    it.each(refusals)('refuses %s', async (_name, sql) => {
      const error = await rejection(sql());
      expect(error.code).toBe('23514');
      expect(error.constraint).toBe('resource_day_locked');
    });

    it('leaves the locked resources unchanged and other days writable', async () => {
      const { rows } = await db.query(
        `SELECT rv.locked, ta.available, ws.stock_l FROM resource_version rv
         JOIN tanker_availability ta USING (resource_version_id)
         JOIN warehouse_stock ws USING (resource_version_id)
         WHERE rv.resource_version_id = '${latest}'`,
      );
      expect(rows).toEqual([{ locked: true, available: true, stock_l: 480000 }]);
      const other = await saveVersion('2026-11-02', 1);
      await db.query(
        `UPDATE warehouse_stock SET stock_l = 470000 WHERE resource_version_id = '${other}'`,
      );
    });
  });
});
