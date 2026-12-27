// The per-day advisory lock (SDD 5.10.3) seen from a test: hold it on a connection of its own, count the
// requests waiting for it, wait for a condition. Shared by resources-lock (saves wait) and trips-update
// (API-08 never waits).
import { Client } from 'pg';
import type { ApiSuite } from './api-suite';

/** Polls `check` every 20 ms until it is true; fails after `ms` with "timed out waiting for <what>". */
export async function until(
  check: () => Promise<boolean>,
  what: string,
  ms = 5_000,
): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** Holds the day's lock on a connection of its own until release() commits. */
export async function holdDayLock(
  connectionString: string,
  day: string,
): Promise<{ release: () => Promise<void> }> {
  const holder = new Client({ connectionString });
  await holder.connect();
  await holder.query('BEGIN');
  await holder.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`day:${day}`]);
  return {
    release: async () => {
      await holder.query('COMMIT');
      await holder.end();
    },
  };
}

/**
 * Requests of one test app waiting for the day's lock: advisory, not granted, on the key
 * hashtext('day:<day>') (pg_locks splits the bigint key into classid, the high 32 bits, and objid, the
 * low 32 bits, with objsubid = 1), from connections named `applicationName` (the test's schema): advisory
 * locks are shared by the whole database, so other test files never count.
 */
export async function dayLockWaiters(
  db: Client,
  day: string,
  applicationName: string,
): Promise<number> {
  const r = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n
       FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
      WHERE l.locktype = 'advisory' AND NOT l.granted AND l.objsubid = 1
        AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database())
        AND ((l.classid::bigint << 32) | l.objid::bigint) = hashtext($1)::bigint
        AND a.application_name = $2`,
    [`day:${day}`, applicationName],
  );
  return r.rows[0]!.n;
}

/** Sends the requests one after the other while the day is locked, then lets them go: they run in this order. */
export async function sendInOrder<T>(
  suite: Pick<ApiSuite, 'db' | 'schema'>,
  day: string,
  requests: readonly (() => Promise<T>)[],
): Promise<T[]> {
  const lock = await holdDayLock(suite.schema.ownerUrl, day);
  const answers: Promise<T>[] = [];
  try {
    for (const send of requests) {
      answers.push(send());
      await until(
        async () => (await dayLockWaiters(suite.db, day, suite.schema.name)) === answers.length,
        `request ${answers.length} to wait for the day lock`,
      );
    }
  } finally {
    await lock.release();
  }
  return Promise.all(answers);
}
