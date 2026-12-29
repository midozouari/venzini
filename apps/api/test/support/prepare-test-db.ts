// Vitest global setup of the API tests: makes sure the venzini_test database exists with the same
// rights as the dev database (docker/db/init/01-roles.sh), so tests never touch dev data. Runs once
// before all API test files. On a brand-new volume docker/db/init/02-test-db.sh already created it.
import { Client } from 'pg';
import { TEST_DATABASE_NAME, testDatabaseUrls, withDatabase } from './test-env';

/**
 * An error that Vitest can print. Vite's module runner crashes while source-mapping the stack of an
 * error thrown from a global setup file ("code.charCodeAt is not a function") and hides the message;
 * a ready-made stack text skips that step. The message is also printed directly, to be sure it is seen.
 */
function setupError(message: string): Error {
  console.error(`\n${message}\n`);
  const error = new Error(message);
  error.stack = `Error: ${message}`;
  return error;
}

async function connect(url: string): Promise<Client> {
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    const reason = typeof code === 'string' ? code : (error as Error).message || 'no answer';
    throw setupError(
      `The test database server is not reachable (${reason}). Start it with pnpm db:up, then run pnpm test:api again.`,
    );
  }
  return client;
}

export default async function setup(): Promise<void> {
  let urls: ReturnType<typeof testDatabaseUrls>;
  try {
    urls = testDatabaseUrls();
  } catch (error) {
    throw setupError((error as Error).message);
  }
  const owner = new URL(urls.owner).username;

  const server = await connect(withDatabase(urls.owner, 'postgres'));
  try {
    const found = await server.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      TEST_DATABASE_NAME,
    ]);
    if (found.rowCount === 0) {
      await server.query(`CREATE DATABASE ${TEST_DATABASE_NAME} OWNER "${owner}"`);
    }
  } finally {
    await server.end();
  }

  // Same rights as the dev database; default privileges cover every schema the owner creates, so the
  // per-file test schemas get them too.
  const database = await connect(urls.owner);
  try {
    await database.query(`
      REVOKE CREATE ON SCHEMA public FROM PUBLIC;
      REVOKE TEMPORARY ON DATABASE ${TEST_DATABASE_NAME} FROM PUBLIC;
      GRANT CONNECT ON DATABASE ${TEST_DATABASE_NAME} TO venzini_app;
      ALTER DEFAULT PRIVILEGES FOR ROLE "${owner}" GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO venzini_app;
      ALTER DEFAULT PRIVILEGES FOR ROLE "${owner}" GRANT USAGE, SELECT ON SEQUENCES TO venzini_app;
    `);
  } finally {
    await database.end();
  }
}
