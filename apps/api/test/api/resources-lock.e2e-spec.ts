// P4-T3 locking (BR-30, SDD 5.10.3, FR-11; TC-FR-11) through HTTP, the real Nest app and PostgreSQL:
// - state transitions: unlocked → saved → locked (as a decision will) → every save refused with 409
//   ERR-VAL-04 (bad shape still 400 first; lock before the row checks); no way back to unlocked;
// - concurrency: two saves of the same day forced to overlap on the per-day advisory lock become
//   versions 4 and 5, the second holding both changes (nothing lost, no 500); other days do not wait;
// - gray box around the service: raw SQL and the repository alone are still refused by the trigger,
//   and Prisma's wrapping of that refusal is recognised;
// - every locked seeded past day gives 409 (P4-T2 gave a 500 from the trigger), the open days 200.
import type { NestExpressApplication } from '@nestjs/platform-express';
import { CSRF_HEADER, CSRF_VALUE, displayDay } from '@venzini/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seed } from '../../prisma/seed-core';
import { isCheckViolation } from '../../src/core/prisma/day-lock';
import { ResourceRepository } from '../../src/resources/resource.repository';
import { ACCOUNTS, DEMO_PASSWORD } from '../support/route-cases';
import { createTestApp, resetRateLimits, TestSchema } from '../support/test-app';

const RESOURCES = '/api/v1/resources';

const schema = new TestSchema();
let app: NestExpressApplication;
let db: Client;
let cookie: string;

beforeAll(async () => {
  await schema.create();
  await seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD });
  app = await createTestApp({ schema });
  db = new Client({ connectionString: schema.ownerUrl });
  await db.connect();
  const res = await request(app.getHttpServer())
    .post('/api/v1/auth/login')
    .set(CSRF_HEADER, CSRF_VALUE)
    .send({ login: ACCOUNTS.dispatcher, password: DEMO_PASSWORD });
  cookie = (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
}, 120_000);

afterAll(async () => {
  await db?.end();
  await app?.close();
  await schema.drop();
});

beforeEach(() => resetRateLimits(app));

interface Body {
  tankers?: { tanker_id: string; available: boolean }[];
  drivers?: { driver_id: string; available: boolean }[];
  stock?: { warehouse_id: string; fuel_type_id: string; stock_l: number }[];
}

function save(day: string, body: Body | object) {
  return request(app.getHttpServer())
    .put(`${RESOURCES}/${day}`)
    .set(CSRF_HEADER, CSRF_VALUE)
    .set('Cookie', cookie)
    .send({ tankers: [], drivers: [], stock: [], ...body });
}

async function versions(day: string) {
  const r = await db.query<{ resource_version_id: string; version_no: number; locked: boolean }>(
    `SELECT resource_version_id, version_no, locked FROM resource_version
      WHERE delivery_day = $1 ORDER BY version_no`,
    [day],
  );
  return r.rows;
}

function expectDecided(res: request.Response, day: string) {
  expect(res.status, JSON.stringify(res.body)).toBe(409);
  expect(res.body.error.code).toBe('ERR-VAL-04');
  expect(res.body.error.message).toBe(
    `The plan for ${displayDay(day)} is already decided. This data can no longer be changed.`,
  );
}

/** Locks the day's latest version, as the decision will (BR-30). */
async function decide(day: string) {
  await db.query(
    `UPDATE resource_version SET locked = true WHERE resource_version_id =
       (SELECT resource_version_id FROM resource_version WHERE delivery_day = $1
         ORDER BY version_no DESC LIMIT 1)`,
    [day],
  );
}

describe('state transitions: unlocked → locked → save refused (BR-30)', () => {
  const DAY = '2026-11-20';
  const change = { tankers: [{ tanker_id: 'T-01', available: true }] };

  it('unlocked: the first save is version 1', async () => {
    const res = await save(DAY, change);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await versions(DAY)).toMatchObject([{ version_no: 1, locked: false }]);
  });

  it('locked: API-06 shows it, and a valid save gets 409 ERR-VAL-04 with nothing written', async () => {
    await decide(DAY);
    const read = await request(app.getHttpServer())
      .get(`${RESOURCES}/${DAY}`)
      .set('Cookie', cookie);
    expect(read.body.locked).toBe(true);

    expectDecided(await save(DAY, { tankers: [{ tanker_id: 'T-01', available: false }] }), DAY);
    expect(await versions(DAY)).toMatchObject([{ version_no: 1, locked: true }]);
  });

  it('locked: a bad body is still 400 (shape first), an unknown ID and no change are 409', async () => {
    const bad = await save(DAY, {
      stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: -1 }],
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error.field).toBe('stock[0].stock_l');
    expectDecided(await save(DAY, { tankers: [{ tanker_id: 'T-99', available: true }] }), DAY);
    expectDecided(await save(DAY, change), DAY);
    expect(await versions(DAY)).toHaveLength(1);
  });

  it('locked → unlocked is refused by the database: there is no way back', async () => {
    await expect(
      db.query(`UPDATE resource_version SET locked = false WHERE delivery_day = $1`, [DAY]),
    ).rejects.toMatchObject({ code: '23514', constraint: 'resource_day_locked' });
    expect(await versions(DAY)).toMatchObject([{ locked: true }]);
  });
});

describe('concurrency: the per-day advisory lock (SDD 5.10.3)', () => {
  const DAY = '2026-11-03';

  /**
   * Saves of this test's own app waiting for the 03 Nov lock: advisory, not granted, on the key
   * hashtext('day:2026-11-03') (pg_locks splits the bigint key into classid, the high 32 bits, and
   * objid, the low 32 bits, with objsubid = 1), from a connection named after this test's schema.
   */
  async function waiters(day: string): Promise<number> {
    const r = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n
         FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
        WHERE l.locktype = 'advisory' AND NOT l.granted AND l.objsubid = 1
          AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database())
          AND ((l.classid::bigint << 32) | l.objid::bigint) = hashtext($1)::bigint
          AND a.application_name = $2`,
      [`day:${day}`, schema.name],
    );
    return r.rows[0]!.n;
  }

  async function until(check: () => Promise<boolean>, what: string, ms = 5_000) {
    const deadline = Date.now() + ms;
    while (!(await check())) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  }

  /** Holds the day's lock on a connection of its own until release() commits. */
  async function holdDayLock(day: string) {
    const holder = new Client({ connectionString: schema.ownerUrl });
    await holder.connect();
    await holder.query('BEGIN');
    await holder.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`day:${day}`]);
    return {
      release: async () => {
        await holder.query('COMMIT');
        await holder.end();
      },
    };
  }

  it('two saves at the same moment: versions 4 and 5, the second holds both changes, no 500', async () => {
    const before = await versions(DAY);
    expect(before.at(-1)).toMatchObject({ resource_version_id: 'RV-0192', version_no: 3 });
    const old = await db.query<{ t01: boolean; d01: boolean }>(
      `SELECT (SELECT available FROM tanker_availability WHERE resource_version_id = 'RV-0192' AND tanker_id = 'T-01') AS t01,
              (SELECT available FROM driver_availability WHERE resource_version_id = 'RV-0192' AND driver_id = 'D-01') AS d01`,
    );
    const { t01, d01 } = old.rows[0]!;

    const lock = await holdDayLock(DAY);
    let results: request.Response[];
    try {
      // Both requests start now and stop at lockDay, inside their transactions.
      const a = save(DAY, { tankers: [{ tanker_id: 'T-01', available: !t01 }] }).then((r) => r);
      const b = save(DAY, { drivers: [{ driver_id: 'D-01', available: !d01 }] }).then((r) => r);
      // Proof that they overlap: both are waiting on the 03 Nov key at the same time.
      await until(async () => (await waiters(DAY)) === 2, 'two saves waiting on the 03 Nov lock');
      await lock.release();
      results = await Promise.all([a, b]);
    } catch (error) {
      await lock.release().catch(() => undefined);
      throw error;
    }

    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(results.map((r) => r.body.version_no).sort()).toEqual([4, 5]);
    const after = await versions(DAY);
    expect(after.map((v) => v.version_no)).toEqual([...before.map((v) => v.version_no), 4, 5]);

    const v5 = after.at(-1)!.resource_version_id;
    const now = await db.query<{ t01: boolean; d01: boolean }>(
      `SELECT (SELECT available FROM tanker_availability WHERE resource_version_id = $1 AND tanker_id = 'T-01') AS t01,
              (SELECT available FROM driver_availability WHERE resource_version_id = $1 AND driver_id = 'D-01') AS d01`,
      [v5],
    );
    expect(now.rows[0]).toEqual({ t01: !t01, d01: !d01 });
  });

  it('the lock is per day: holding 03 Nov does not delay a save of 04 Nov', async () => {
    const lock = await holdDayLock(DAY);
    try {
      const res = await save('2026-11-04', { tankers: [{ tanker_id: 'T-02', available: true }] });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(await waiters(DAY)).toBe(0);
    } finally {
      await lock.release();
    }
  });
});

describe('the trigger still refuses without the service (gray box, BR-30)', () => {
  const PAST = '2026-11-01';

  it.each([
    [
      'a new version of a locked day',
      `INSERT INTO resource_version (delivery_day, version_no, saved_by, saved_at)
       SELECT $1::date, 99, id, now() FROM app_user WHERE login = 'karim.b'`,
    ],
    [
      'a new availability row in a locked version',
      `INSERT INTO tanker_availability (resource_version_id, tanker_id, available)
       SELECT resource_version_id, 'T-99', true FROM resource_version WHERE delivery_day = $1::date AND locked LIMIT 1`,
    ],
    [
      'a stock change in a locked version',
      `UPDATE warehouse_stock SET stock_l = stock_l + 1 WHERE resource_version_id IN
         (SELECT resource_version_id FROM resource_version WHERE delivery_day = $1::date)`,
    ],
  ])('raw SQL: refuses %s (23514, resource_day_locked)', async (_, sql) => {
    await expect(db.query(sql, [PAST])).rejects.toMatchObject({
      code: '23514',
      constraint: 'resource_day_locked',
    });
  });

  it('the repository alone (no service check) is refused, the error is recognised, nothing is kept', async () => {
    const repo = app.get(ResourceRepository);
    const user = await db.query<{ id: string }>(`SELECT id FROM app_user WHERE login = 'karim.b'`);
    const before = await versions(PAST);
    const error = await repo
      .transaction((tx) =>
        repo.createVersion(tx, {
          delivery_day: PAST,
          version_no: 99,
          saved_by: user.rows[0]!.id,
          saved_at: new Date(),
          tankers: [{ tanker_id: 'T-01', available: true }],
          drivers: [],
          stock: [],
        }),
      )
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(error).not.toBeNull();
    expect(isCheckViolation(error)).toBe(true);
    expect(await repo.isLocked(PAST)).toBe(true);
    expect(await versions(PAST)).toEqual(before);
  });

  it('the database says an open day and a day without resources are not locked', async () => {
    const repo = app.get(ResourceRepository);
    expect(await repo.isLocked('2026-11-03')).toBe(false);
    expect(await repo.isLocked('2026-01-15')).toBe(false); // no resources at all
  });
});

describe('locked seeded past days give 409, never a 500 (P4-T2 finding)', () => {
  it('every day the seed locked (01 Nov and earlier) refuses a save with 409 ERR-VAL-04', async () => {
    const locked = await db.query<{ day: string }>(
      `SELECT DISTINCT to_char(delivery_day, 'YYYY-MM-DD') AS day FROM resource_version
        WHERE locked AND resource_version_id <= 'RV-0192' ORDER BY day`, // seeded IDs only
    );
    const days = locked.rows.map((r) => r.day);
    expect(days).toContain('2026-11-01');
    expect(days.every((d) => d <= '2026-11-01')).toBe(true);
    for (const day of days) {
      const res = await save(day, {
        stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: 4242 }],
      });
      expectDecided(res, day);
    }
  });

  it.each([
    ['03 Nov (not decided)', '2026-11-03'],
    ['15 Jan 2026 (no resources yet)', '2026-01-15'],
  ])('%s still saves: 200', async (_, day) => {
    const res = await save(day, {
      stock: [{ warehouse_id: 'WH-NOR', fuel_type_id: 'P95', stock_l: 4343 }],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  });
});
