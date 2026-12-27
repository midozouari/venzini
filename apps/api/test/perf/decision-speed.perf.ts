// P7 Build 4b, the speed of the decisions and of their history, over HTTP and with the real PostgreSQL:
// - NFR-19 for a rejection (API-15): 30 rejections of the seeded plan, each with its new plan; limit 10 s;
// - NFR-20 for the history (API-17): 50 rows out of 10,000 entries, limit 200 ms, without and with filters and search.
// The entries are copies of real ones (whole snapshots). They live in the schema of this file, which is dropped at the
// end as in every API test: nothing is deleted from the log, whose protection stays as it is.
// Local measurement, reported and not asserted. Run: pnpm --filter @venzini/api perf:decisions (needs pnpm db:up).
import { performance } from 'node:perf_hooks';
import type { PlanView } from '@venzini/contracts';
import { expect, it } from 'vitest';
import { FixedClock } from '../../src/testing/fixed-clock';
import { useApiSuite } from '../support/api-suite';
import { type Filters, historyCalls } from '../support/history-calls';
import { planCalls } from '../support/plan-suite';
import { resetRateLimits } from '../support/test-app';
import { quantile } from './routing-perf-kit';

const ENTRIES = 10_000;
const suite = useApiSuite({ clock: new FixedClock('2026-11-02T07:00:00.000Z') });
const { startAgain, send, byId, decide16 } = planCalls(suite);
const { get, list } = historyCalls(suite);

const report = (label: string, limit_ms: number, ms: number[]) =>
  console.log(
    JSON.stringify({
      label,
      limit_ms,
      runs: ms.length,
      median_ms: Math.round(quantile(ms, 0.5)),
      p95_ms: Math.round(quantile(ms, 0.95)),
      max_ms: Math.round(Math.max(...ms)),
    }),
  );

it('NFR-19: 30 rejections, each with a new plan', async () => {
  const ms: number[] = [];
  let view: PlanView = await startAgain();
  while (ms.length < 30) {
    resetRateLimits(suite.app); // 120 requests per minute otherwise
    if (ms.length % 10 === 0) view = await startAgain();
    const from = performance.now();
    const res = await send(view, 'reject');
    ms.push(performance.now() - from);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    view = await byId(res.body.plan.plan_id);
  }
  report('NFR-19 API-15 reject, SC-01', 10_000, ms);
});

it('NFR-20: API-17 with 10,000 entries', async () => {
  const { answer } = await decide16(await startAgain(), 'approve_all');
  const { rows } = await suite.db.query<{ have: number }>(
    'SELECT count(*)::int AS have FROM decision_log_entry',
  );
  // One decided plan a day (its deliveries and its plan entry), repeated into the past.
  await suite.db.query(
    `INSERT INTO decision_log_entry
     SELECT (jsonb_populate_record(e, jsonb_build_object(
              'entry_id', gen_random_uuid(),
              'decided_at', e.decided_at - n * interval '1 day',
              'was_edited', n % 4 = 0,
              'decision', CASE WHEN n % 7 = 0 THEN 'rejected' ELSE 'approved' END,
              'user_id', CASE WHEN n % 3 = 0 THEN (SELECT id FROM app_user WHERE login = 'youssef.t')
                              ELSE e.user_id END))).*
       FROM generate_series(1, $2) n CROSS JOIN decision_log_entry e
      WHERE e.entry_id = ANY($1)
      LIMIT $2`,
    [answer.log_entry_ids, ENTRIES - rows[0]!.have],
  );
  await suite.db.query('ANALYZE decision_log_entry');
  const all = await list();
  expect(all.total).toBe(ENTRIES);

  const manager = all.items[0]!.manager.id;
  const station = all.items.find((i) => i.station_id)!.station_id!;
  const range = { from: '2026-01-01', to: '2026-06-30' };
  const cases: [string, Filters][] = [
    ['no filter, first page', {}],
    ['no filter, last page', { page: ENTRIES / 50 }],
    ['one day', { from: '2026-10-01', to: '2026-10-01' }],
    ['six months', range],
    ['type modified', { type: 'modified' }],
    ['station', { station }],
    ['user', { user: manager }],
    ['search: a station ID', { q: station }],
    ['search: a manager', { q: 'youssef' }],
    ['search: nothing found', { q: 'no such station' }],
    [
      'every filter and a search',
      { ...range, type: 'modified', station, user: manager, q: 'sara' },
    ],
  ];
  for (const [label, query] of cases) {
    const ms: number[] = [];
    for (let i = 0; i < 40; i++) {
      resetRateLimits(suite.app);
      const from = performance.now();
      const res = await get('', query);
      ms.push(performance.now() - from);
      expect(res.status).toBe(200);
    }
    report(`NFR-20 API-17, ${label}`, 200, ms);
  }
});
