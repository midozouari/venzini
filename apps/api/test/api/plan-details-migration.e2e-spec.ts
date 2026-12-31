// P6-T5 migration 20261225090000_plan_details (plan.notes, route.segments, stop.wait_min) on a database
// that already has plans: the 31 seeded plans and a draft, their routes and stops keep every value, get the defaults,
// and the P2-T4 triggers make the new columns of a decided plan read-only.
import { PlanNotes } from '@venzini/contracts';
import type { Client } from 'pg';
import { describe, expect, it } from 'vitest';
import { DRAFT_PLAN_ID } from '../support/draft-plan';
import { type Rows, usePlanMigration } from '../support/plan-migration';

const ADDED = { plan: 'notes', route: 'segments', stop: 'wait_min' } as const;
const TABLES = ['plan', 'route', 'stop'] as const;

/** Every row of the three tables, without the new columns. */
async function rowsOf(owner: Client): Promise<Rows> {
  const all: Rows = {};
  for (const table of TABLES) {
    const { rows: found } = await owner.query<{ r: unknown }>(
      `SELECT to_jsonb(t) - '${ADDED[table]}' AS r FROM ${table} t ORDER BY ${table}_id`,
    );
    all[table] = found.map((x) => x.r);
  }
  return all;
}

const { app, before, rows, refusal } = usePlanMigration(
  '20261225090000_plan_details',
  async (owner) => {
    for (const table of TABLES)
      await owner.query(`ALTER TABLE ${table} DROP COLUMN ${ADDED[table]}`);
  },
  rowsOf,
);

describe('migration plan_details on a database with plans', () => {
  it('keeps every row and every value', async () => {
    expect(before()['plan']).toHaveLength(32);
    expect(before()['route']!.length).toBeGreaterThan(0);
    expect(before()['stop']!.length).toBeGreaterThan(0);
    expect(await rows()).toEqual(before());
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
