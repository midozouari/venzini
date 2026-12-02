// pnpm db:reset [--scenario SC-0x]: drops and recreates the LOCAL dev database, applies the migrations
// and seeds it (SDD 5.11.3, FR-74 alternative flow, P2-T6). Refuses anything that is not the dev
// database of docker-compose.dev.yml (localhost:5433/venzini) or runs with NODE_ENV=production.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { loadRootEnv, parseSeedArgs } from './seed';
import { seed, SeedRefusedError } from './seed-core';

const DEV_HOSTS = ['localhost', '127.0.0.1'];
const DEV_PORT = '5433';
const DEV_DATABASE = 'venzini';

/** Throws unless the URL is the local dev database; checked before any connection is made. */
export function checkResetTarget(url: string | undefined, nodeEnv: string | undefined): URL {
  if (nodeEnv === 'production')
    throw new SeedRefusedError('db:reset never runs with NODE_ENV=production.');
  if (!url) throw new SeedRefusedError('MIGRATE_DATABASE_URL is not set (see .env.example).');
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new SeedRefusedError('MIGRATE_DATABASE_URL is not a valid URL.');
  }
  const database = parsed.pathname.replace(/^\//, '');
  if (!DEV_HOSTS.includes(parsed.hostname) || parsed.port !== DEV_PORT || database !== DEV_DATABASE)
    throw new SeedRefusedError(
      `db:reset only resets the local dev database (localhost:${DEV_PORT}/${DEV_DATABASE}); ` +
        `MIGRATE_DATABASE_URL points at ${parsed.hostname}:${parsed.port || '5432'}/${database}.`,
    );
  return parsed;
}

const withDatabase = (url: URL, database: string) => {
  const u = new URL(url.toString());
  u.pathname = `/${database}`;
  return u.toString();
};

async function main(): Promise<void> {
  loadRootEnv();
  const { scenario } = parseSeedArgs(process.argv.slice(2));
  const url = checkResetTarget(process.env.MIGRATE_DATABASE_URL, process.env.NODE_ENV);
  const owner = decodeURIComponent(url.username);

  // 1. Drop and recreate the database (connected to "postgres"; open connections are closed).
  const server = new Client({ connectionString: withDatabase(url, 'postgres') });
  await server.connect();
  try {
    await server.query(`DROP DATABASE IF EXISTS "${DEV_DATABASE}" WITH (FORCE)`);
    await server.query(`CREATE DATABASE "${DEV_DATABASE}" OWNER "${owner}"`);
  } finally {
    await server.end();
  }

  // 2. The rights of docker/db/init/01-roles.sh (the role venzini_app already exists; the init script
  //    runs only on a new volume, and dropping the database lost its database and schema rights).
  const db = new Client({ connectionString: url.toString() });
  await db.connect();
  try {
    await db.query(`
      ALTER SCHEMA public OWNER TO "${owner}";
      REVOKE CREATE ON SCHEMA public FROM PUBLIC;
      GRANT CONNECT ON DATABASE "${DEV_DATABASE}" TO venzini_app;
      GRANT USAGE ON SCHEMA public TO venzini_app;
      ALTER DEFAULT PRIVILEGES FOR ROLE "${owner}" IN SCHEMA public
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO venzini_app;
      ALTER DEFAULT PRIVILEGES FOR ROLE "${owner}" IN SCHEMA public
        GRANT USAGE, SELECT ON SEQUENCES TO venzini_app;
    `);
  } finally {
    await db.end();
  }

  // 3. Migrations (prisma.config.ts reads MIGRATE_DATABASE_URL), then the seed.
  const apiRoot = resolve(__dirname, '..');
  const prismaCli = createRequire(resolve(apiRoot, 'package.json')).resolve(
    'prisma/build/index.js',
  );
  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
    cwd: apiRoot,
    stdio: 'inherit',
  });
  const result = await seed({
    connectionString: url.toString(),
    demoPassword: process.env.DEMO_PASSWORD ?? '',
    scenario,
  });
  if (result.status === 'seeded')
    console.log(
      `db:reset: database ${DEV_DATABASE} recreated, migrated and seeded with ${result.scenario}.`,
    );
}

if (require.main === module) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`db:reset: failed. ${message}`);
    process.exit(1);
  });
}
