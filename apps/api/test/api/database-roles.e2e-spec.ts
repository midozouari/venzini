// P3-T9 database roles, gray box on PostgreSQL (SDD 5.5.5, 5.11.4, 6.1.4 A01/A04; checklist item 3):
// the API's runtime role venzini_app reads and writes rows and nothing more.
// - it cannot create, alter or drop tables, schemas, functions, triggers or indexes, nor empty a table;
// - it is no superuser, creates no database or role, cannot replicate or bypass row security, and is
//   no member of venzini_owner;
// - its table rights are exactly SELECT, INSERT, UPDATE, DELETE, except the decision log (SELECT and
//   INSERT only, TC-SEC-07), the stored forecasts (the same, migration 20261223090000), the edits of a plan
//   (the same, migration 20261227090000) and Prisma's migration history (none, migration 20261204120000).
// - of the functions that work with the owner's rights, it has one, purge_old_rows (SDD 5.5.5), without a parameter.
// The decision-log refusals of UPDATE, DELETE and TRUNCATE themselves (as venzini_app and as the
// owner, trigger) are tested in decision-log-protection.e2e-spec.ts and not repeated here.
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestSchema } from '../support/test-app';

const schema = new TestSchema();
let app: Client;

beforeAll(async () => {
  await schema.create();
  app = new Client({ connectionString: schema.appUrl });
  await app.connect();
}, 120_000);

afterAll(async () => {
  await app?.end();
  await schema.drop();
});

/** The PostgreSQL error code of a statement run as venzini_app, or null when it succeeded. */
async function errorCodeOf(sql: string): Promise<string | null> {
  try {
    await app.query(sql);
    return null;
  } catch (error) {
    return (error as { code?: string }).code ?? 'unknown';
  }
}

/** The tables venzini_app can only read and add to. */
const APPEND_ONLY = new Set(['decision_log_entry', 'forecast', 'plan_edit']);

/** 42501 insufficient_privilege (also "must be owner of table"). */
const DENIED = '42501';

describe('venzini_app cannot change the schema (decision table: statement → refused)', () => {
  it.each([
    ['CREATE TABLE in its schema', 'CREATE TABLE evil (id int)'],
    ['CREATE TABLE in public', 'CREATE TABLE public.evil (id int)'],
    ['CREATE SCHEMA', 'CREATE SCHEMA evil'],
    ['CREATE TEMPORARY TABLE', 'CREATE TEMPORARY TABLE evil (id int)'],
    ['ALTER TABLE ADD COLUMN', 'ALTER TABLE app_user ADD COLUMN evil int'],
    ['ALTER TABLE DROP CONSTRAINT', 'ALTER TABLE app_user DROP CONSTRAINT app_user_pkey'],
    ['ALTER TABLE DISABLE TRIGGER', 'ALTER TABLE decision_log_entry DISABLE TRIGGER ALL'],
    ['DROP TABLE', 'DROP TABLE station'],
    ['DROP TABLE decision log', 'DROP TABLE decision_log_entry'],
    ['CREATE INDEX', 'CREATE INDEX evil ON app_user (login)'],
    ['CREATE FUNCTION', 'CREATE FUNCTION evil() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$'],
    [
      'CREATE TRIGGER',
      'CREATE TRIGGER evil BEFORE INSERT ON app_user FOR EACH ROW EXECUTE FUNCTION decision_log_append_only()',
    ],
    ['TRUNCATE a table', 'TRUNCATE app_user CASCADE'],
    ['TRUNCATE the decision log', 'TRUNCATE decision_log_entry'],
    [
      'UPDATE a stored forecast',
      "UPDATE forecast SET baseline_note = NULL WHERE forecast_id = 'none'",
    ],
    ['DELETE a stored forecast', "DELETE FROM forecast WHERE forecast_id = 'none'"],
    ['TRUNCATE the stored forecasts', 'TRUNCATE forecast'],
    ['UPDATE an edit', "UPDATE plan_edit SET kind = kind WHERE edit_id = 'none'"],
    ['DELETE an edit', "DELETE FROM plan_edit WHERE edit_id = 'none'"],
    ['TRUNCATE the edits', 'TRUNCATE plan_edit'],
    ['read the migration history', 'SELECT * FROM _prisma_migrations'],
    ['erase the migration history', 'DELETE FROM _prisma_migrations'],
    ['CREATE ROLE', 'CREATE ROLE evil'],
    ['CREATE DATABASE', 'CREATE DATABASE evil'],
  ])('%s → refused', async (_label, sql) => {
    expect(await errorCodeOf(sql)).toBe(DENIED);
  });

  it('while it can still read and write ordinary rows', async () => {
    expect(await errorCodeOf('SELECT count(*) FROM app_user')).toBeNull();
    expect(
      await errorCodeOf("UPDATE station SET name = name WHERE station_id = 'none'"),
    ).toBeNull();
  });
});

describe('venzini_app has only the rights it needs (gray box)', () => {
  it('role attributes: no superuser, database, role, replication or RLS bypass; no memberships', async () => {
    const { rows } = await app.query<Record<string, boolean>>(
      `SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, rolcanlogin
         FROM pg_roles WHERE rolname = current_user`,
    );
    expect(rows[0]).toEqual({
      rolsuper: false,
      rolcreatedb: false,
      rolcreaterole: false,
      rolreplication: false,
      rolbypassrls: false,
      rolcanlogin: true,
    });
    const member = await app.query(
      `SELECT r.rolname FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.roleid
        WHERE m.member = (SELECT oid FROM pg_roles WHERE rolname = current_user)`,
    );
    expect(member.rows).toEqual([]);
  });

  it('no CREATE on its schema or on the database, and no temporary tables', async () => {
    const { rows } = await app.query<Record<string, boolean>>(
      `SELECT has_schema_privilege(current_schema(), 'CREATE') AS on_schema,
              has_database_privilege(current_database(), 'CREATE') AS on_database,
              has_database_privilege(current_database(), 'TEMPORARY') AS temporary`,
    );
    expect(rows[0]).toEqual({ on_schema: false, on_database: false, temporary: false });
  });

  it('exact table rights: SELECT, INSERT, UPDATE, DELETE; decision log, edits and forecast SELECT, INSERT; migrations none', async () => {
    const { rows } = await app.query<{ table: string; rights: string[] }>(
      `SELECT t.tablename AS table,
              ARRAY(SELECT p FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE',
                                               'REFERENCES','TRIGGER']) AS p
                     WHERE has_table_privilege(format('%I.%I', t.schemaname, t.tablename), p)
                    ) AS rights
         FROM pg_tables t WHERE t.schemaname = current_schema() ORDER BY t.tablename`,
    );
    expect(rows.length).toBeGreaterThan(10);
    for (const { table, rights } of rows) {
      const expected = APPEND_ONLY.has(table)
        ? ['SELECT', 'INSERT']
        : table === '_prisma_migrations'
          ? []
          : ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];
      expect(rights, table).toEqual(expected);
    }
  });

  it("one function with the owner's rights: the daily purge, no parameter, a fixed search_path, for venzini_app only", async () => {
    const { rows } = await app.query(
      `SELECT p.proname AS name, p.pronargs AS parameters, p.proconfig AS settings, r.rolname AS owner,
              ARRAY(SELECT coalesce(g.rolname, 'PUBLIC') || ' ' || a.privilege_type
                      FROM aclexplode(p.proacl) a LEFT JOIN pg_roles g ON g.oid = a.grantee
                     ORDER BY 1)::text[] AS rights
         FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
        WHERE p.pronamespace = current_schema()::regnamespace AND p.prosecdef`,
    );
    const owner = (rows[0] as { owner: string }).owner;
    expect(owner).not.toBe('venzini_app');
    expect(rows).toEqual([
      {
        name: 'purge_old_rows',
        parameters: 0,
        settings: [`search_path=${schema.name}, pg_temp`],
        owner,
        rights: [`${owner} EXECUTE`, 'venzini_app EXECUTE'].sort((a, b) => a.localeCompare(b)),
      },
    ]);
  });

  it('no right it holds can be passed on (no GRANT OPTION)', async () => {
    const { rows } = await app.query<{ count: string }>(
      `SELECT count(*) FROM pg_tables t
        WHERE t.schemaname = current_schema()
          AND has_table_privilege(format('%I.%I', t.schemaname, t.tablename), 'SELECT WITH GRANT OPTION')`,
    );
    expect(Number(rows[0]!.count)).toBe(0);
  });
});
