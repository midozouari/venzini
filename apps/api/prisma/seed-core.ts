// Database seed (SDD 5.11.3, FR-74; P2-T6): loads the v1 sample data set of @venzini/sample-data into
// an empty database, in one transaction, as the owner role venzini_owner. Used by prisma/seed.ts
// (pnpm seed, the Docker migrate service), scripts/db-reset.ts and the API tests.
//
// - Role: venzini_owner (MIGRATE_DATABASE_URL), like the migrations: only it may move the ID sequences
//   (setval), and the runtime role venzini_app stays minimal. The P2-T4 triggers still apply to it.
// - All or nothing: any error rolls the whole transaction back, so the database stays empty.
// - Order (docs/sample-data-rules.md §11): resource versions are locked and decided plans switched to
//   decided only after their child rows (BR-30 and P2-T4 triggers); the decision log comes last.
import { hash } from '@node-rs/argon2';
import {
  applyScenario,
  buildDataset,
  type Dataset,
  type Scenario,
  type SequenceMaxima,
} from '@venzini/sample-data/dataset';
import { Client } from 'pg';
import { PASSWORD_HASH_OPTIONS } from '../src/auth/password-hash-options';

/** Rows per INSERT statement. */
const BATCH_SIZE = 5_000;

export type TableName = keyof Dataset;

export interface SeedOptions {
  /** Owner connection (MIGRATE_DATABASE_URL), possibly bound to a schema (tests). */
  connectionString: string;
  /** Password of every sample account; hashed, never stored or printed. */
  demoPassword: string;
  scenario?: Scenario;
  /** The base data set when it is already built: for several databases in a row (test/browser). */
  built?: ReturnType<typeof buildDataset>;
  /** A database that already has data: refuse (pnpm seed) or skip (Docker start). */
  whenFilled?: 'refuse' | 'skip';
  /** Test hook: fail on purpose just before inserting this table, to prove the rollback. */
  failBefore?: TableName;
}

export type SeedResult =
  | {
      status: 'seeded';
      scenario: Scenario;
      counts: Record<TableName, number>;
      sequences: SequenceMaxima;
    }
  | { status: 'skipped' };

export class SeedRefusedError extends Error {}

/** Refuses a missing, short or placeholder DEMO_PASSWORD (SRS DE-01: at least 10 characters). */
export function checkDemoPassword(password: string | undefined): string {
  if (!password) throw new SeedRefusedError('DEMO_PASSWORD is not set (see .env.example).');
  if (password.length < 10)
    throw new SeedRefusedError('DEMO_PASSWORD must have at least 10 characters.');
  if (password.startsWith('change-me'))
    throw new SeedRefusedError(
      'DEMO_PASSWORD still has the placeholder of .env.example; choose your own.',
    );
  return password;
}

/** Inserts rows with their own columns; columns left out keep their database defaults. */
async function insertRows(db: Client, table: string, rows: object[]): Promise<void> {
  if (rows.length === 0) return;
  const columns = Object.keys(rows[0] as Record<string, unknown>);
  const list = columns.map((c) => `"${c}"`).join(', ');
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    await db.query(
      `INSERT INTO "${table}" (${list}) SELECT ${list} FROM json_populate_recordset(NULL::"${table}", $1::json)`,
      [JSON.stringify(rows.slice(i, i + BATCH_SIZE))],
    );
  }
}

export async function seed(options: SeedOptions): Promise<SeedResult> {
  const demoPassword = checkDemoPassword(options.demoPassword);
  const scenario = options.scenario ?? 'SC-01';
  const { dataset: base, sequences } = options.built ?? buildDataset();
  const data = applyScenario(base, scenario);
  // Each account gets its own salt (PHC string: $argon2id$v=19$m=19456,t=2,p=1$...).
  const users = await Promise.all(
    data.app_user.map(async (u) => ({
      ...u,
      password_hash: await hash(demoPassword, PASSWORD_HASH_OPTIONS),
    })),
  );

  const db = new Client({ connectionString: options.connectionString });
  await db.connect();
  try {
    await db.query('BEGIN');
    // Two seeds at the same time: the second waits here, then finds the data.
    await db.query('LOCK TABLE app_user, station IN EXCLUSIVE MODE');
    const filled = await db.query<{ n: string }>(
      'SELECT (SELECT count(*) FROM app_user) + (SELECT count(*) FROM station) AS n',
    );
    if (Number(filled.rows[0]?.n) > 0) {
      await db.query('ROLLBACK');
      if (options.whenFilled === 'skip') return { status: 'skipped' };
      throw new SeedRefusedError(
        'The database already has data; the seed only fills an empty database. Use pnpm db:reset.',
      );
    }

    const insert = async (table: TableName, rows: object[]) => {
      if (options.failBefore === table)
        throw new Error(`Seed stopped on purpose before ${table} (test)`);
      await insertRows(db, table, rows);
    };

    await insert('fuel_type', data.fuel_type);
    await insert('warehouse', data.warehouse);
    await insert('station', data.station);
    await insert('tank', data.tank);
    // Tanker capacity = sum of compartments is checked at commit (deferred trigger).
    await insert('tanker', data.tanker);
    await insert('tanker_compartment', data.tanker_compartment);
    await insert('driver', data.driver);
    await insert('sales_history', data.sales_history);
    await insert('external_factor', data.external_factor);
    await insert('distance_entry', data.distance_entry);
    await insert('app_user', users);
    await insert('parameter', data.parameter);
    await insert('session', data.session);
    await insert('login_attempt', data.login_attempt);

    // BR-30: insert versions unlocked, add their rows, then lock the decided days.
    await insert(
      'resource_version',
      data.resource_version.map((r) => ({ ...r, locked: false })),
    );
    await insert('tanker_availability', data.tanker_availability);
    await insert('driver_availability', data.driver_availability);
    await insert('warehouse_stock', data.warehouse_stock);
    await db.query(
      'UPDATE resource_version SET locked = true WHERE resource_version_id = ANY($1)',
      [data.resource_version.filter((r) => r.locked).map((r) => r.resource_version_id)],
    );

    await insert('forecast', data.forecast);

    // P2-T4: insert plans as drafts, add their rows, switch the decided ones, then log the decisions.
    await insert(
      'plan',
      data.plan.map((p) => ({ ...p, status: p.status === 'decided' ? 'draft' : p.status })),
    );
    await insert('route', data.route);
    await insert('stop', data.stop);
    await insert('stop_quantity', data.stop_quantity);
    await insert('risk', data.risk);
    await insert('plan_edit', data.plan_edit);
    await db.query("UPDATE plan SET status = 'decided' WHERE plan_id = ANY($1)", [
      data.plan.filter((p) => p.status === 'decided').map((p) => p.plan_id),
    ]);
    await insert('decision_log_entry', data.decision_log_entry);

    // Generated IDs continue after the sample IDs (PL-2212, RV-0193, ...).
    for (const [sequence, max] of Object.entries(sequences))
      if (max > 0) await db.query('SELECT setval($1::regclass, $2)', [sequence, max]);

    await db.query('COMMIT');
    const counts = Object.fromEntries(
      Object.entries(data).map(([table, rows]) => [table, (rows as unknown[]).length]),
    ) as Record<TableName, number>;
    return { status: 'seeded', scenario, counts, sequences };
  } catch (error) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await db.end();
  }
}
