// P5-T4 migration 20261223090000_forecast_api (TBL-17 uncertain_reason; venzini_app SELECT and INSERT
// only on forecast), on an empty database and on one seeded before the migration, whose 40 fc-sim-1.1.0
// rows have no uncertain sentence although some are uncertain.
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seed } from '../../prisma/seed-core';
import { DEMO_PASSWORD } from '../support/route-cases';
import { TestSchema } from '../support/test-app';

const MIGRATION = '20261223090000_forecast_api';
const CHECK = 'forecast_uncertain_reason_check';

/** The column, the check (and whether it is validated) and venzini_app's rights on forecast. */
async function state(db: Client) {
  const column = await db.query<{ type: string; length: number }>(
    `SELECT data_type AS type, character_maximum_length AS length FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'forecast' AND column_name = 'uncertain_reason'`,
  );
  const check = await db.query<{ validated: boolean }>(
    `SELECT convalidated AS validated FROM pg_constraint
      WHERE conname = $1 AND conrelid = 'forecast'::regclass`,
    [CHECK],
  );
  const rights = await db.query<{ p: string }>(
    `SELECT p FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) AS p
      WHERE has_table_privilege('venzini_app', format('%I.forecast', current_schema()), p)`,
  );
  return {
    column: column.rows[0] ?? null,
    check: check.rows[0] ?? null,
    rights: rights.rows.map((r) => r.p),
  };
}

/** One forecast row as the owner writes it; confidence and sentence vary. */
const insertRow = (db: Client, id: string, confidence: number, reason: string | null) =>
  db.query(
    `INSERT INTO forecast (forecast_id, station_id, fuel_type_id, reference_date, model_version,
       input_version, daily_values, factors, overall_confidence, baseline, uncertain_reason)
     VALUES ($1, 'ST014', 'P95', '2026-11-02', 'fc-test-0.0.1', $1, $2, '[]', $3, 'own', $4)`,
    [id, JSON.stringify(Array.from({ length: 7 }, () => ({}))), confidence, reason],
  );

async function errorCode(work: Promise<unknown>): Promise<string | null> {
  try {
    await work;
    return null;
  } catch (error) {
    return (error as { code?: string }).code ?? 'unknown';
  }
}

describe('on an empty database', () => {
  const schema = new TestSchema();
  let db: Client;

  beforeAll(async () => {
    await schema.create();
    db = new Client({ connectionString: schema.ownerUrl });
    await db.connect();
  }, 120_000);

  afterAll(async () => {
    await db?.end();
    await schema.drop();
  });

  it('adds the column and the check, and leaves venzini_app SELECT and INSERT', async () => {
    expect(await state(db)).toEqual({
      column: { type: 'character varying', length: 200 },
      check: { validated: false },
      rights: ['SELECT', 'INSERT'],
    });
  });

  it('then the seed fills the sentence of every uncertain row, and only of those', async () => {
    await seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD });
    const { rows } = await db.query<{ uncertain: boolean; reason: string | null }>(
      'SELECT uncertain, uncertain_reason AS reason FROM forecast',
    );
    expect(rows).toHaveLength(40);
    expect(rows.some((r) => r.uncertain)).toBe(true);
    for (const r of rows) expect(r.reason !== null, JSON.stringify(r)).toBe(r.uncertain);
  }, 120_000); // the whole seed: 3 to 7 s alone, over 30 s when every API test file runs together

  it('checks every new row: a sentence exactly below 70% (BR-27)', async () => {
    expect(await errorCode(insertRow(db, 'FC-M-1', 69, null))).toBe('23514');
    expect(await errorCode(insertRow(db, 'FC-M-2', 70, 'Confidence is 70%.'))).toBe('23514');
    expect(await errorCode(insertRow(db, 'FC-M-3', 69, 'Confidence is 69%.'))).toBeNull();
    expect(await errorCode(insertRow(db, 'FC-M-4', 70, null))).toBeNull();
  });
});

describe('on a database seeded before the migration', () => {
  const schema = new TestSchema();
  let db: Client;

  beforeAll(async () => {
    await schema.create();
    await seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD });
    db = new Client({ connectionString: schema.ownerUrl });
    await db.connect();
    // Back to the state before the migration: the seeded rows without the column, the old rights, and
    // the migration not recorded; then the real `prisma migrate deploy` applies it.
    await db.query(`ALTER TABLE forecast DROP CONSTRAINT ${CHECK}`);
    await db.query('ALTER TABLE forecast DROP COLUMN uncertain_reason');
    await db.query('GRANT UPDATE, DELETE, TRUNCATE ON forecast TO venzini_app');
    await db.query('DELETE FROM _prisma_migrations WHERE migration_name = $1', [MIGRATION]);
    expect((await state(db)).column).toBeNull();
    schema.deploy();
  }, 120_000);

  afterAll(async () => {
    await db?.end();
    await schema.drop();
  });

  it('applies, keeps the 40 rows, and leaves the uncertain ones without a sentence', async () => {
    expect(await state(db)).toEqual({
      column: { type: 'character varying', length: 200 },
      check: { validated: false },
      rights: ['SELECT', 'INSERT'],
    });
    const { rows } = await db.query<{ uncertain: boolean; reason: string | null }>(
      'SELECT uncertain, uncertain_reason AS reason FROM forecast',
    );
    expect(rows).toHaveLength(40);
    expect(rows.filter((r) => r.uncertain).length).toBeGreaterThan(0);
    expect(rows.every((r) => r.reason === null)).toBe(true);
  });

  it('and checks every row written after it', async () => {
    expect(await errorCode(insertRow(db, 'FC-M-5', 50, null))).toBe('23514');
    expect(await errorCode(insertRow(db, 'FC-M-6', 50, 'Confidence is 50%.'))).toBeNull();
  });
});
