// A migration of the plan tables on a database that already has plans, decided ones and an open one (CQ-P7-14).
import { Client, type DatabaseError } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { seed } from '../../prisma/seed-core';
import { DEMO_PASSWORD } from './accounts';
import { insertDraftPlan } from './draft-plan';
import { TestSchema } from './test-schema';

/** Every row of some tables, without the columns the migration adds. */
export type Rows = Record<string, unknown[]>;

/**
 * Call once at the top of a file. Before its tests, `undo` takes the database back to the state before the migration
 * `name`, `rowsOf` reads the rows, then the real `prisma migrate deploy` applies it.
 */
export function usePlanMigration(
  name: string,
  undo: (owner: Client) => Promise<unknown>,
  rowsOf: (owner: Client) => Promise<Rows>,
) {
  const schema = new TestSchema();
  const owner = new Client({ connectionString: schema.ownerUrl });
  const app = new Client({ connectionString: schema.appUrl });
  let before: Rows;

  beforeAll(async () => {
    await schema.create();
    await seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD });
    await owner.connect();
    await app.connect();
    await insertDraftPlan(owner);
    await undo(owner);
    await owner.query('DELETE FROM _prisma_migrations WHERE migration_name = $1', [name]);
    before = await rowsOf(owner);
    schema.deploy();
  }, 120_000);

  afterAll(async () => {
    await app.end();
    await owner.end();
    await schema.drop();
  });

  return {
    /** A connection as the application. */
    app,
    before: () => before,
    rows: () => rowsOf(owner),
    /** The constraint that refuses a statement of the application, or undefined when it is accepted. */
    async refusal(sql: string): Promise<string | undefined> {
      const error = await app.query(sql).then(
        () => null,
        (e: unknown) => e as DatabaseError,
      );
      return error?.constraint;
    },
  };
}
