import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/** The only database the API tests may touch (never the dev database "venzini"). */
export const TEST_DATABASE_NAME = 'venzini_test';

export interface TestDatabaseUrls {
  /** Runtime role venzini_app, as the API connects. */
  app: string;
  /** Owner role venzini_owner: creates the database, schemas and runs migrations. */
  owner: string;
}

/**
 * Reads TEST_DATABASE_URL and TEST_MIGRATE_DATABASE_URL (repo-root .env locally; set directly in CI)
 * and refuses anything that does not point at the venzini_test database.
 */
export function testDatabaseUrls(): TestDatabaseUrls {
  const envFile = resolve(__dirname, '../../../../.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const app = process.env.TEST_DATABASE_URL;
  const owner = process.env.TEST_MIGRATE_DATABASE_URL;
  if (!app || !owner) {
    throw new Error(
      'TEST_DATABASE_URL and TEST_MIGRATE_DATABASE_URL must be set (see .env.example) to run the API tests.',
    );
  }
  for (const [name, url] of Object.entries({
    TEST_DATABASE_URL: app,
    TEST_MIGRATE_DATABASE_URL: owner,
  })) {
    if (new URL(url).pathname !== `/${TEST_DATABASE_NAME}`) {
      throw new Error(
        `${name} must point at the ${TEST_DATABASE_NAME} database, never at dev data.`,
      );
    }
  }
  return { app, owner };
}

/** The same server and credentials, connected to another database (e.g. "postgres"). */
export function withDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}
