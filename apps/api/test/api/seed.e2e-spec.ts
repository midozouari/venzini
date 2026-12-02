// P2-T6 seed (SDD 5.11.3, FR-74) into real test schemas (venzini_test), as the owner role like
// pnpm seed: row counts, sequence positions, passwords, rania.m's lock, locked days, decided plans,
// a refused or skipped second seed, all or nothing on failure, a scenario, and db:reset's guard.
import { verify } from '@node-rs/argon2';
import { applyScenario, buildDataset, type Dataset } from '@venzini/sample-data/dataset';
import { Client, type DatabaseError } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkResetTarget } from '../../prisma/db-reset';
import { parseSeedArgs } from '../../prisma/seed';
import { seed, SeedRefusedError, type SeedResult, type TableName } from '../../prisma/seed-core';
import { TestSchema } from '../support/test-app';

const DEMO_PASSWORD = 'test-demo-password';

async function countAll(db: Client, tables: string[]): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const t of tables) {
    const { rows } = await db.query<{ n: string }>(`SELECT count(*) AS n FROM "${t}"`);
    counts[t] = Number(rows[0]?.n);
  }
  return counts;
}

describe('seed SC-01 (base set)', () => {
  const schema = new TestSchema();
  let app: Client;
  let result: SeedResult;
  let data: Dataset;

  beforeAll(async () => {
    await schema.create();
    result = await seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD });
    data = buildDataset().dataset;
    app = new Client({ connectionString: schema.appUrl });
    await app.connect();
  }, 120_000);

  afterAll(async () => {
    await app?.end();
    await schema.drop();
  });

  it('fills all 26 tables with the data set, read back as venzini_app', async () => {
    expect(result.status).toBe('seeded');
    const tables = Object.keys(data);
    const counts = await countAll(app, tables);
    expect(counts).toEqual(Object.fromEntries(tables.map((t) => [t, data[t as TableName].length])));
    expect(counts.sales_history).toBe(42_106);
  });

  it('moves every ID sequence past the sample IDs', async () => {
    const { rows } = await app.query(
      `SELECT next_plan_id() AS plan, next_resource_version_id() AS rv, next_route_id() AS route,
              next_stop_id() AS stop, next_risk_id() AS risk, next_plan_edit_id() AS edit`,
    );
    expect(rows[0]).toEqual({
      plan: 'PL-2212',
      rv: 'RV-0193',
      route: 'R-40',
      stop: 'S-57',
      risk: 'RK-13',
      edit: 'E-026',
    });
  });

  it('hashes DEMO_PASSWORD with Argon2id (19 MiB, 2 iterations) and a salt per account', async () => {
    const { rows } = await app.query<{ login: string; password_hash: string }>(
      'SELECT login, password_hash FROM app_user ORDER BY login',
    );
    expect(rows).toHaveLength(7);
    for (const r of rows) {
      expect(r.password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
      expect(await verify(r.password_hash, DEMO_PASSWORD)).toBe(true);
      expect(await verify(r.password_hash, 'wrong-password')).toBe(false);
    }
    expect(new Set(rows.map((r) => r.password_hash)).size).toBe(7);
  });

  it('locks rania.m until 12 minutes after the demo clock', async () => {
    const { rows } = await app.query<{ locked_until: Date }>(
      "SELECT locked_until FROM app_user WHERE login = 'rania.m'",
    );
    expect(rows[0]?.locked_until.toISOString()).toBe('2026-11-02T07:12:00.000Z');
  });

  it('locks every past day’s resources (BR-30) and leaves 03 Nov open', async () => {
    const { rows } = await app.query<{ day: string }>(
      'SELECT delivery_day::text AS day FROM resource_version WHERE NOT locked',
    );
    expect(rows.map((r) => r.day)).toEqual(['2026-11-03']);
    const error = await app
      .query(
        `INSERT INTO resource_version (delivery_day, version_no, saved_by, saved_at)
        SELECT '2026-11-01', 3, id, now() FROM app_user WHERE login = 'karim.b'`,
      )
      .catch((e: DatabaseError) => e);
    expect((error as DatabaseError).constraint).toBe('resource_day_locked');
  });

  it('stores past plans as decided (P2-T4) and PL-2211 as the open plan of 03 Nov', async () => {
    const { rows } = await app.query<{ plan_id: string; status: string; is_current: boolean }>(
      "SELECT plan_id, status, is_current FROM plan WHERE status <> 'decided'",
    );
    expect(rows).toEqual([{ plan_id: 'PL-2211', status: 'draft', is_current: true }]);
    const error = await app
      .query("UPDATE route SET km = 1 WHERE plan_id = 'PL-2204'")
      .catch((e: DatabaseError) => e);
    expect((error as DatabaseError).constraint).toBe('plan_decided_read_only');
    const { rows: log } = await app.query('SELECT count(*)::int AS n FROM decision_log_entry');
    expect(log[0].n).toBe(30);
  });

  it('refuses a second seed (pnpm seed) or skips it (Docker start), changing nothing', async () => {
    const before = await countAll(app, ['app_user', 'plan', 'sales_history']);
    await expect(
      seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD }),
    ).rejects.toThrow(SeedRefusedError);
    await expect(
      seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD, whenFilled: 'skip' }),
    ).resolves.toEqual({ status: 'skipped' });
    expect(await countAll(app, ['app_user', 'plan', 'sales_history'])).toEqual(before);
  }, 60_000);
});

describe('seed: all or nothing', () => {
  const schema = new TestSchema();
  let owner: Client;

  beforeAll(async () => {
    await schema.create();
    owner = new Client({ connectionString: schema.ownerUrl });
    await owner.connect();
  });

  afterAll(async () => {
    await owner?.end();
    await schema.drop();
  });

  it('leaves the database empty when the seed fails halfway', async () => {
    await expect(
      seed({
        connectionString: schema.ownerUrl,
        demoPassword: DEMO_PASSWORD,
        failBefore: 'decision_log_entry',
      }),
    ).rejects.toThrow('stopped on purpose');
    const counts = await countAll(owner, [
      'fuel_type',
      'station',
      'sales_history',
      'app_user',
      'plan',
      'route',
    ]);
    expect(Object.values(counts).every((n) => n === 0)).toBe(true);
    const { rows } = await owner.query('SELECT last_value::int AS v, is_called FROM plan_seq');
    expect(rows[0]).toEqual({ v: 1, is_called: false });
  }, 60_000);

  it('refuses a missing, short or placeholder DEMO_PASSWORD before connecting', async () => {
    for (const password of ['', 'short', 'change-me-demo-password'])
      await expect(
        seed({ connectionString: 'postgresql://nobody@invalid/x', demoPassword: password }),
      ).rejects.toThrow(SeedRefusedError);
  });
});

describe('seed --scenario SC-07 (risk boundaries)', () => {
  const schema = new TestSchema();
  let app: Client;

  beforeAll(async () => {
    await schema.create();
    await seed({
      connectionString: schema.ownerUrl,
      demoPassword: DEMO_PASSWORD,
      scenario: 'SC-07',
    });
    app = new Client({ connectionString: schema.appUrl });
    await app.connect();
  }, 120_000);

  afterAll(async () => {
    await app?.end();
    await schema.drop();
  });

  it('loads the scenario’s tank levels and confidences, and no 03 Nov plan', async () => {
    const expected = applyScenario(buildDataset().dataset, 'SC-07');
    const st001 = expected.tank.find((t) => t.station_id === 'ST001' && t.fuel_type_id === 'P95')!;
    const { rows } = await app.query(
      "SELECT current_level_l FROM tank WHERE station_id = 'ST001' AND fuel_type_id = 'P95'",
    );
    expect(rows[0].current_level_l).toBe(st001.current_level_l);
    const { rows: fc } = await app.query(
      "SELECT overall_confidence, uncertain FROM forecast WHERE (station_id, fuel_type_id) IN (('ST004', 'P95'), ('ST006', 'DIESEL')) ORDER BY station_id",
    );
    expect(fc).toEqual([
      { overall_confidence: 69, uncertain: true },
      { overall_confidence: 70, uncertain: false },
    ]);
    const { rows: plans } = await app.query(
      "SELECT count(*)::int AS n FROM plan WHERE delivery_day = '2026-11-03'",
    );
    expect(plans[0].n).toBe(0);
  });
});

describe('pnpm seed and pnpm db:reset arguments and guard', () => {
  it('reads --scenario and --skip-if-seeded, and refuses unknown scenarios', () => {
    expect(parseSeedArgs([])).toEqual({ scenario: 'SC-01', skipIfSeeded: false });
    expect(parseSeedArgs(['--scenario', 'SC-03b', '--skip-if-seeded'])).toEqual({
      scenario: 'SC-03b',
      skipIfSeeded: true,
    });
    expect(() => parseSeedArgs(['--scenario', 'SC-09'])).toThrow(SeedRefusedError);
  });

  it('lets db:reset touch only the local dev database', () => {
    const dev = 'postgresql://venzini_owner:x@localhost:5433/venzini';
    expect(checkResetTarget(dev, 'development').hostname).toBe('localhost');
    expect(
      checkResetTarget('postgresql://venzini_owner:x@127.0.0.1:5433/venzini', undefined).port,
    ).toBe('5433');
    for (const url of [
      'postgresql://venzini_owner:x@localhost:5433/venzini_test',
      'postgresql://venzini_owner:x@db:5432/venzini',
      'postgresql://venzini_owner:x@localhost:5432/venzini',
      'postgresql://venzini_owner:x@example.com:5433/venzini',
      'not a url',
      undefined,
    ])
      expect(() => checkResetTarget(url, 'development'), String(url)).toThrow(SeedRefusedError);
    expect(() => checkResetTarget(dev, 'production')).toThrow(SeedRefusedError);
  });
});
