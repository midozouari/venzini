// P7 Build 1 migration 20261226090000_plan_inputs (plan.inputs, plan.constraints) on a database that already has
// plans, decided ones included: every row of the plan tables and of the decision log keeps every value, old
// plans get NULL and '{}', and the P2-T4 triggers make both columns of a decided plan read-only.
import { Client, type DatabaseError } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seed } from '../../prisma/seed-core';
import { PlanConstraints } from '../../src/routing/plan-inputs';
import { DRAFT_PLAN_ID, insertDraftPlan } from '../support/draft-plan';
import { DEMO_PASSWORD } from '../support/route-cases';
import { TestSchema } from '../support/test-app';

const MIGRATION = '20261226090000_plan_inputs';
const TABLES = [
  'plan',
  'route',
  'stop',
  'stop_quantity',
  'risk',
  'plan_edit',
  'decision_log_entry',
];

const schema = new TestSchema();
let owner: Client;
let app: Client;
let before: Record<string, unknown[]>;

/** Every row of the plan tables, without the new columns. */
async function rows(): Promise<Record<string, unknown[]>> {
  const all: Record<string, unknown[]> = {};
  for (const table of TABLES) {
    const { rows: found } = await owner.query<{ r: unknown }>(
      `SELECT to_jsonb(t) - 'inputs' - 'constraints' AS r FROM ${table} t ORDER BY to_jsonb(t)::text`,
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
  await owner.query('ALTER TABLE plan DROP COLUMN inputs, DROP COLUMN constraints');
  await owner.query('DELETE FROM _prisma_migrations WHERE migration_name = $1', [MIGRATION]);
  before = await rows();
  schema.deploy();
}, 120_000);

afterAll(async () => {
  await app?.end();
  await owner?.end();
  await schema.drop();
});

describe('migration plan_inputs on a database with plans', () => {
  it('keeps every row and every value, decided plans and the decision log included', async () => {
    const statuses = (before['plan'] as { status: string }[]).map((p) => p.status);
    expect(statuses).toHaveLength(32);
    expect(statuses.filter((s) => s === 'decided').length).toBeGreaterThan(0);
    for (const table of ['route', 'stop', 'stop_quantity', 'decision_log_entry'])
      expect(before[table]!.length, table).toBeGreaterThan(0);
    // The order of the rows is the text of the whole row, which the new columns change.
    const sorted = (all: Record<string, unknown[]>) =>
      Object.entries(all).map(([table, list]) => [
        table,
        list.map((r) => JSON.stringify(r)).sort((a, b) => a.localeCompare(b)),
      ]);
    expect(sorted(await rows())).toEqual(sorted(before));
  });

  it('gives the old plans no inputs and no constraints', async () => {
    const { rows: plans } = await app.query('SELECT DISTINCT inputs, constraints FROM plan');
    expect(plans).toEqual([{ inputs: null, constraints: {} }]);
    expect(PlanConstraints.parse({})).toEqual({ fixed: [], rejected: [] });
  });

  it.each([
    [`UPDATE plan SET inputs = '{}' WHERE plan_id = 'PL-2204'`],
    [`UPDATE plan SET constraints = '{"fixed": []}' WHERE plan_id = 'PL-2204'`],
  ])('a decided plan stays read-only: %s', async (sql) => {
    expect(await refusal(sql)).toBe('plan_decided_read_only');
  });

  it('a draft can be written by the application', async () => {
    const set = `UPDATE plan SET inputs = '{}', constraints = '{"fixed": []}' WHERE plan_id = '${DRAFT_PLAN_ID}'`;
    expect((await app.query(set)).rowCount).toBe(1);
  });
});
