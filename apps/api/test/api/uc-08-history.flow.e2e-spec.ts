// P7 flow test of UC-08 "Consult the decision history" (Requirement Elicitation 10, UC-08; SRS FR-72, FR-73; SDD API-15 to API-18), step
// by step through the real API and PostgreSQL. The steps build on each other.
import { CSRF_HEADER, CSRF_VALUE, type DecisionListItem, type PlanView } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { historyCalls } from '../support/history-calls';
import { reorderOf, stopAt, stopsOf } from '../support/plan-bodies';
import { usePlanSuite } from '../support/plan-suite';

const { suite, generate, edit, decide15, decide16 } = usePlanSuite();
const { get, list, entry } = historyCalls(suite);
const TODAY = '2026-11-02'; // the demo clock
const ROLES = ['manager', 'dispatcher', 'admin'] as const;

describe('UC-08 Consult the decision history', () => {
  let rejected: string;
  let view: PlanView;
  let today: DecisionListItem[];

  it('precondition: the manager rejects one delivery, changes the new plan and approves the rest', async () => {
    const plan = await generate();
    rejected = stopsOf(plan)[0]!.station_id;
    ({ view } = await decide15(plan, rejected, 'reject', 'Station closed for works.'));
    view = await edit(view, reorderOf(view));
    ({ view } = await decide16(view, 'approve_all'));
  });

  it.each(ROLES)('the %s opens the history: the newest decisions are first', async (role) => {
    const { items, total } = await list({ page_size: 20 }, role);
    expect(total).toBe(30 + 1 + stopsOf(view).length + 1);
    expect(items[0]).toMatchObject({ scope: 'plan', plan_label: 'modified' });
    const times = items.map((i) => i.decided_at);
    expect(times).toEqual(times.toSorted((a, b) => b.localeCompare(a)));
  });

  it.each(ROLES)('the %s filters by day, action, station and text', async (role) => {
    today = (await list({ from: TODAY, to: TODAY }, role)).items;
    expect(today).toHaveLength(stopsOf(view).length + 2);
    const refused = await list({ from: TODAY, type: 'not_dispatched', q: rejected }, role);
    expect(refused.items.map((i) => [i.station_id, i.decision])).toEqual([[rejected, 'rejected']]);
    const none = await list({ q: 'no such station' }, role);
    expect([none.items, none.total]).toEqual([[], 0]);
  });

  it.each(ROLES)(
    'the %s opens an entry: recommendation, final version, edits, risks',
    async (role) => {
      const line = today.find((i) => i.scope === 'action' && i.plan_label === 'modified')!;
      const full = await entry(line.entry_id, role);
      expect(full).toMatchObject(line);
      expect(full.edits).toHaveLength(1);
      expect(full.risks_shown).toHaveLength(line.risk_count);
      expect(full.final_version).toMatchObject({
        plan_id: view.plan.plan_id,
        est_arrival: stopAt(view, line.station_id!)!.est_arrival,
        manager_name: 'Sara M.',
      });
      const refusal = today.find((i) => i.plan_label === 'not dispatched')!;
      expect((await entry(refusal.entry_id, role)).note).toBe('Station closed for works.');
    },
  );

  it.each(ROLES)('the %s can change nothing', async (role) => {
    const { entry_id } = today[0]!;
    const before = await entry(entry_id, role);
    for (const method of ['put', 'patch', 'delete'] as const) {
      const req = suite
        .http()
        [method](`/api/v1/decisions/${entry_id}`)
        .set(CSRF_HEADER, CSRF_VALUE);
      expect((await req.set('Cookie', await suite.loginAs(role)).send({ note: 'x' })).status).toBe(
        404,
      );
    }
    expect(await entry(entry_id, role)).toEqual(before);
  });

  it('a wrong date range is refused with its reason, and an unknown entry is not found', async () => {
    const res = await get('', { from: TODAY, to: '2026-11-01' });
    expect([res.status, res.body.error.message]).toEqual([
      400,
      'To: must be on or after the start date',
    ]);
    expect((await get('/unknown')).status).toBe(404);
  });
});
