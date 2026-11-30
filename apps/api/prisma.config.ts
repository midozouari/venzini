// Prisma CLI configuration (prisma generate, migrate, seed). Not used by the API at runtime.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'prisma/config';

// Same repo-root .env as the API and Docker Compose (SDD 5.11.2); variables already set win.
const envFile = resolve(__dirname, '../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

// SDD 5.11.2: migrations and the seed run as the owner role, never as venzini_app.
// prisma generate needs no database, so the URL may be absent (for example in CI).
const migrateUrl = process.env.MIGRATE_DATABASE_URL;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  ...(migrateUrl ? { datasource: { url: migrateUrl } } : {}),
});
