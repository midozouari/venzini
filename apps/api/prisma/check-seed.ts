// P2-T8 CI check after `pnpm seed`: the database at MIGRATE_DATABASE_URL holds exactly the rows of the
// base set SC-01 (SDD 5.11.3, 8.2), table by table: never fewer (a partial seed) and never more (a
// duplicated seed). Exits 1 on any difference. Usage (from apps/api): tsx prisma/check-seed.ts
import { buildDataset } from '@venzini/sample-data/dataset';
import { Client } from 'pg';
import { loadRootEnv } from './seed';
import type { TableName } from './seed-core';

/** Table → expected and actual row counts; only the tables that differ. */
export async function seedDifferences(
  connectionString: string,
): Promise<Record<string, { expected: number; actual: number }>> {
  const { dataset } = buildDataset();
  const db = new Client({ connectionString });
  await db.connect();
  try {
    const differences: Record<string, { expected: number; actual: number }> = {};
    for (const table of Object.keys(dataset) as TableName[]) {
      const { rows } = await db.query<{ n: string }>(`SELECT count(*) AS n FROM "${table}"`);
      const actual = Number(rows[0]?.n);
      const expected = dataset[table].length;
      if (actual !== expected) differences[table] = { expected, actual };
    }
    return differences;
  } finally {
    await db.end();
  }
}

async function main(): Promise<void> {
  loadRootEnv();
  const url = process.env.MIGRATE_DATABASE_URL;
  if (!url) throw new Error('MIGRATE_DATABASE_URL is not set (see .env.example).');
  const differences = await seedDifferences(url);
  const wrong = Object.entries(differences);
  if (wrong.length) {
    for (const [table, { expected, actual }] of wrong)
      console.error(`check-seed: ${table} has ${actual} rows, expected ${expected}.`);
    process.exit(1);
  }
  console.log(`check-seed: all ${Object.keys(buildDataset().dataset).length} tables match SC-01.`);
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(`check-seed: failed. ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
