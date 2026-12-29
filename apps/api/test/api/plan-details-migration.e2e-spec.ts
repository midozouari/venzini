// P6-T5 migration 20261225090000_plan_details (plan.notes, route.segments, stop.wait_min) on a database
// that already has plans: the 31 seeded plans and a draft, their routes and stops keep every value, get the defaults,
// and the P2-T4 triggers make the new columns of a decided plan read-only.
import { PlanNotes } from '@venzini/contracts';
import { Client, type DatabaseError } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seed } from '../../prisma/seed-core';
import { DRAFT_PLAN_ID, insertDraftPlan } from '../support/draft-plan';
import { DEMO_PASSWORD } from '../support/route-cases';
import { TestSchema } from '../support/test-app';

const MIGRATION = '20261225090000_plan_details';
const ADDED = { plan: 'notes', route: 'segments', stop: 'wait_min' } as const;
const TABLES = ['plan', 'route', 'stop'] as const;

const schema = new TestSchema();
let owner: Client;
let app: Client;
let before: Record<string, unknown[]>;

/** Every row of the three tables, without the new columns. */
async function rows(): Promise<Record<string, unknown[]>> {
  const all: Record<string, unknown[]> = {};
  for (const table of TABLES) {
    const { rows: found } = await owner.query<{ r: unknown }>(
      `SELECT to_jsonb(t) - '${ADDED[table]}' AS r FROM ${table} t ORDER BY ${table}_id`,
    );
    all[table] = found.map((x) => x.r);
  }
  return all;
}

async function refusal(sql: string): Promise<string | undefined> {
  const error = await app.query(sql).then(
    () => null,
    (e: unknown) => e as DatabaseError,
  );
  return error?.constraint;
}

beforeAll(async () => {
  await schema.create();
  await seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD });
  owner = new Client({ connectionString: schema.ownerUrl });
  app = new Client({ connectionString: schema.appUrl });
  await owner.connect();
  await app.connect();
  await insertDraftPlan(owner);
  // Back to the state before the migration, then the real `prisma migrate deploy` applies it.
  for (const table of TABLES) await owner.query(`ALTER TABLE ${table} DROP COLUMN ${ADDED[table]}`);
  await owner.query('DELETE FROM _prisma_migrations WHERE migration_name = $1', [MIGRATION]);
  before = await rows();
  schema.deploy();
}, 120_000);

afterAll(async () => {
  await app?.end();
  await owner?.end();
  await schema.drop();
});

describe('migration plan_details on a database with plans', () => {
  it('keeps every row and every value', async () => {
    expect(before['plan']).toHaveLength(32);
    expect(before['route']!.length).toBeGreaterThan(0);
    expect(before['stop']!.length).toBeGreaterThan(0);
    expect(await rows()).toEqual(before);
  });

  it('gives the old rows the defaults, and {} reads as nothing noted', async () => {
    const { rows: plans } = await app.query<{ notes: unknown }>('SELECT DISTINCT notes FROM plan');
    expect(plans).toEqual([{ notes: {} }]);
    expect(PlanNotes.parse(plans[0]!.notes).data_unavailable).toEqual([]);
    const { rows: routes } = await app.query('SELECT DISTINCT segments FROM route');
    expect(routes).toEqual([{ segments: [] }]);
    const { rows: stops } = await app.query('SELECT DISTINCT wait_min FROM stop');
    expect(stops).toEqual([{ wait_min: 0 }]);
  });

  it.each([
    [`UPDATE plan SET notes = '{"unpaired_tankers": ["T-06"]}' WHERE plan_id = 'PL-2204'`],
    [`UPDATE route SET segments = '[{}]' WHERE plan_id = 'PL-2204'`],
    [`UPDATE stop SET wait_min = 5 WHERE plan_id = 'PL-2204'`],
  ])('a decided plan stays read-only: %s', async (sql) => {
    expect(await refusal(sql)).toBe('plan_decided_read_only');
  });

  it('a draft can be written; a negative wait is refused', async () => {
    const draft = `WHERE plan_id = '${DRAFT_PLAN_ID}'`;
    expect(await refusal(`UPDATE stop SET wait_min = -1 ${draft}`)).toBe('stop_wait_min_check');
    expect((await app.query(`UPDATE stop SET wait_min = 5 ${draft}`)).rowCount).toBe(12);
    expect((await app.query(`UPDATE route SET segments = '[]' ${draft}`)).rowCount).toBe(6);
    expect((await app.query(`UPDATE plan SET notes = '{}' ${draft}`)).rowCount).toBe(1);
  });
});
