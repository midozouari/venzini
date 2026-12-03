// pnpm seed [--scenario SC-0x]: fills an EMPTY database with the sample data set (SDD 5.11.3, P2-T6).
// Reads MIGRATE_DATABASE_URL (owner role) and DEMO_PASSWORD from the environment or the repo-root .env;
// never prints the password. --skip-if-seeded (Docker migrate service): a filled database is skipped
// instead of refused. Demo accounts with a shared password: never seed a real deployment.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { isScenario, SCENARIO_DESCRIPTIONS, type Scenario } from '@venzini/sample-data/dataset';
import { seed, SeedRefusedError } from './seed-core';

/** --scenario SC-0x (default SC-01) and --skip-if-seeded. */
export function parseSeedArgs(argv: string[]): { scenario: Scenario; skipIfSeeded: boolean } {
  const i = argv.indexOf('--scenario');
  const value = i >= 0 ? argv[i + 1] : 'SC-01';
  if (!value || !isScenario(value))
    throw new SeedRefusedError(
      `Unknown scenario "${value ?? ''}". Use one of: SC-01 … SC-08, SC-03a/b/c.`,
    );
  return { scenario: value, skipIfSeeded: argv.includes('--skip-if-seeded') };
}

export function loadRootEnv(): void {
  const envFile = resolve(__dirname, '../../../.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
}

async function main(): Promise<void> {
  loadRootEnv();
  const { scenario, skipIfSeeded } = parseSeedArgs(process.argv.slice(2));
  const url = process.env.MIGRATE_DATABASE_URL;
  if (!url) throw new SeedRefusedError('MIGRATE_DATABASE_URL is not set (see .env.example).');
  const started = Date.now();
  const result = await seed({
    connectionString: url,
    demoPassword: process.env.DEMO_PASSWORD ?? '',
    scenario,
    whenFilled: skipIfSeeded ? 'skip' : 'refuse',
  });
  if (result.status === 'skipped') {
    console.log('seed: the database already has data, skipped.');
    return;
  }
  const rows = Object.values(result.counts).reduce((a, b) => a + b, 0);
  console.log(
    `seed: ${result.scenario} (${SCENARIO_DESCRIPTIONS[result.scenario]}): ${rows} rows in 26 tables, ` +
      `${((Date.now() - started) / 1000).toFixed(1)} s.`,
  );
}

if (require.main === module) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`seed: failed, nothing was written. ${message}`);
    process.exit(1);
  });
}
