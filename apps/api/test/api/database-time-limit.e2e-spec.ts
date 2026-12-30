// P8-T6 (SEC-P6-03): a blocked query is stopped by the time limit of the database, its request gets a clean error, its
// connection is free again, and a plan that waits too long has its own sentence instead of a 500.
import { formatMessage } from '@venzini/contracts';
import { Client } from 'pg';
import { expect, it } from 'vitest';
import { DATABASE_LIMITS } from '../../src/core/prisma/prisma.service';
import { FixedClock } from '../../src/testing/fixed-clock';
import { useApiSuite } from '../support/api-suite';
import { planCalls } from '../support/plan-suite';

const logLines: string[] = [];
const suite = useApiSuite({ clock: new FixedClock('2026-11-02T07:00:00.000Z'), logLines });
const { post, everyRow, generate, copyResources, withSalesOf } = planCalls(suite);

/**
 * Reserved for this file: the blocked plan holds the lock of its day for 10 seconds, and that lock is shared by all the
 * test files (one database). A file that needs the same day would wait until its own 10-second limit and get a 500.
 * A plan can be made for the 7 days after the latest sales, so the sales of this schema go on until 12 Nov.
 */
const RESERVED_DAY = '2026-11-19';
const LATEST_SALES = '2026-11-12';

/** The answer, and how long it took in ms. */
async function timed<T>(ask: () => PromiseLike<T>) {
  const start = performance.now();
  const res = await ask();
  return { res, ms: performance.now() - start };
}

it('a plan and a page that wait for a locked table: both are stopped at the limit, then everything works', async () => {
  await withSalesOf(LATEST_SALES, async () => {
    await copyResources(RESERVED_DAY);
    const cookie = await suite.loginAs('manager');
    const network = () => suite.http().get('/api/v1/network').set('Cookie', cookie);
    expect((await network()).status).toBe(200);
    const rows = await everyRow();

    const holder = new Client({ connectionString: suite.schema.ownerUrl });
    await holder.connect();
    // Tables of this schema only. The blocked plan also holds the lock of its day: see RESERVED_DAY.
    await holder.query('BEGIN');
    await holder.query(`LOCK TABLE ${suite.schema.name}.plan IN EXCLUSIVE MODE`);
    // The plan first: it reads the stations and calculates, then waits to be stored.
    const plan = timed(() => post(RESERVED_DAY));
    await new Promise((r) => setTimeout(r, 4_000));
    await holder.query(`LOCK TABLE ${suite.schema.name}.station IN ACCESS EXCLUSIVE MODE`);
    const read = timed(network);
    try {
      const [blockedPlan, blockedRead] = await Promise.all([plan, read]);
      expect([blockedPlan.res.status, blockedPlan.res.body]).toEqual([
        422,
        { error: { code: 'ERR-PLAN-03', message: formatMessage('ERR-PLAN-03', {}, 'too_slow') } },
      ]);
      expect([blockedRead.res.status, blockedRead.res.body]).toEqual([
        500,
        { error: { code: 'ERR-SYS-01', message: formatMessage('ERR-SYS-01', {}, 'unexpected') } },
      ]);
      for (const { ms } of [blockedPlan, blockedRead]) {
        expect(ms).toBeGreaterThan(DATABASE_LIMITS.query - 500);
        expect(ms).toBeLessThan(DATABASE_LIMITS.query + 6_000);
      }
      // PostgreSQL itself stopped them: nobody waits any more.
      const waiting = await suite.db.query(
        `SELECT 1 FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'`,
        [suite.schema.name],
      );
      expect(waiting.rowCount).toBe(0);
      expect(logLines.filter((l) => l.includes('57014'))).toHaveLength(2);
    } finally {
      await holder.query('ROLLBACK');
      await holder.end();
    }
    expect((await network()).status).toBe(200);
    expect(await everyRow()).toEqual(rows);
    await generate(RESERVED_DAY);
  });
}, 60_000);
