// P8-T4: the databases of the browser tests. One ready-made database per scenario is migrated and seeded once
// per run; PostgreSQL then copies it for each test in a fraction of a second. All their names start with
// venzini_e2e_, so a run can remove everything it made, also what a crash has left behind.
import { randomBytes } from 'node:crypto';
import { Client } from 'pg';
import { buildDataset, type Scenario } from '@venzini/sample-data/dataset';
import { seed } from '../../prisma/seed-core';
import { testDatabaseUrls, withDatabase } from '../support/test-env';
import { migrate } from '../support/test-schema';

const PREFIX = 'venzini_e2e_';
/** The password of every sample account here; e2e/real/fixtures.ts types it. */
const DEMO_PASSWORD = 'test-demo-password';

const urls = testDatabaseUrls();
export const ownerUrl = (database: string) => withDatabase(urls.owner, database);
export const appUrl = (database: string) => withDatabase(urls.app, database);
const readyMade = (scenario: Scenario) =>
  `${PREFIX}ready_${scenario.toLowerCase().replaceAll('-', '_')}`;

export async function query(database: string, text: string): Promise<Record<string, unknown>[]> {
  const client = new Client({ connectionString: ownerUrl(database) });
  await client.connect();
  try {
    return (await client.query<Record<string, unknown>>(text)).rows;
  } finally {
    await client.end();
  }
}

/** Commands on the server itself, never on a database of the user. */
const server = (text: string) => query('postgres', text);

/** The migrations run once, into an empty database; each scenario then fills a copy of it. */
export async function makeReady(scenarios: Scenario[]): Promise<void> {
  await removeAll();
  const empty = `${PREFIX}empty`;
  await server(`CREATE DATABASE ${empty}`);
  const owner = new URL(urls.owner).username;
  // The same rights as in docker/db/init/01-roles.sh.
  await query(
    empty,
    `REVOKE CREATE ON SCHEMA public FROM PUBLIC;
     GRANT USAGE ON SCHEMA public TO venzini_app;
     ALTER DEFAULT PRIVILEGES FOR ROLE "${owner}" GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO venzini_app;
     ALTER DEFAULT PRIVILEGES FOR ROLE "${owner}" GRANT USAGE, SELECT ON SEQUENCES TO venzini_app;`,
  );
  migrate(ownerUrl(empty), 'public');
  const built = buildDataset();
  await Promise.all(
    scenarios.map(async (scenario) => {
      const name = readyMade(scenario);
      await server(`CREATE DATABASE ${name} TEMPLATE ${empty}`);
      const connectionString = ownerUrl(name);
      await seed({ connectionString, demoPassword: DEMO_PASSWORD, scenario, built });
    }),
  );
}

export async function copyFor(scenario: Scenario): Promise<string> {
  const name = `${PREFIX}${randomBytes(6).toString('hex')}`;
  await server(`CREATE DATABASE ${name} TEMPLATE ${readyMade(scenario)}`);
  return name;
}

export const remove = (database: string) =>
  server(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);

export async function removeAll(): Promise<void> {
  const left = await server(
    `SELECT datname FROM pg_database WHERE starts_with(datname, '${PREFIX}')`,
  );
  for (const { datname } of left) await remove(datname as string);
}
