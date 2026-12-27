// P7 Build 4b: the entries API-15 and API-16 write, read back through API-17 and API-18: their label (UI-07), the
// `type` filter, the strict snapshots, and what a new name of a station or a manager changes (FR-72, FR-73).
import {
  CSRF_HEADER,
  CSRF_VALUE,
  DecidedActionSnapshot,
  DecidedPlanSnapshot,
  type DecisionListItem,
  type PlanView,
} from '@venzini/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { historyCalls } from '../support/history-calls';
import { quantityOf, reorderOf, stopAt, stopsOf } from '../support/plan-bodies';
import { usePlanSuite } from '../support/plan-suite';

const { suite, startAgain, edit, decide15, decide16 } = usePlanSuite({ reuse: true });
const { list, entry } = historyCalls(suite);

let plan: PlanView;
beforeEach(async () => {
  plan = await startAgain();
});

const TYPES = ['approved', 'rejected', 'modified', 'not_dispatched'] as const;
/** The types that must find an entry with this label. */
const TYPES_OF: Record<DecisionListItem['plan_label'], (typeof TYPES)[number][]> = {
  'as recommended': ['approved'],
  modified: ['approved', 'modified'],
  'not dispatched': ['rejected', 'not_dispatched'],
};

/** The lines of these entries, after checking that the filter and the full entry agree with each label. */
async function linesOf(ids: readonly string[]): Promise<DecisionListItem[]> {
  const found = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const type of TYPES)
    for (const i of (await list({ type, page_size: 200 })).items) found.get(i.entry_id)?.push(type);
  const lines = (await list({ page_size: 200 })).items.filter((i) => found.has(i.entry_id));
  expect(lines).toHaveLength(ids.length);
  for (const line of lines) {
    expect(found.get(line.entry_id), line.plan_label).toEqual(TYPES_OF[line.plan_label]);
    expect(await entry(line.entry_id)).toMatchObject(line);
  }
  return lines;
}
const labelsOf = async (ids: readonly string[]) => (await linesOf(ids)).map((l) => l.plan_label);

/** The plan with one delivery moved to another tanker that is not overloaded by it, and its station. */
async function moved(start: PlanView): Promise<{ view: PlanView; station: string }> {
  let view = start;
  for (const from of start.routes)
    for (const to of start.routes) {
      if (from.tanker_id === to.tanker_id || from.home_warehouse_id !== to.home_warehouse_id)
        continue;
      const { station_id: station } = from.stops[0]!;
      const target = view.routes.find(
        (r) => r.tanker_id === to.tanker_id && r.trip_no === to.trip_no,
      );
      view = await edit(view, {
        kind: 'move',
        stop_id: stopAt(view, station)!.stop_id,
        to_route_id: target!.route_id,
        position: 1,
      });
      if (!view.risks.some((r) => r.blocks_approval)) return { view, station };
      view = await edit(view, { kind: 'reset' });
    }
  throw new Error('every move overloads its tanker');
}

describe('the label of an entry, and the type filter with it (UI-07)', () => {
  it('an approval without change: as recommended, no cost difference', async () => {
    const { answer } = await decide15(plan, stopsOf(plan)[0]!.station_id, 'approve');
    const [line] = await linesOf(answer.log_entry_ids);
    expect(line).toMatchObject({
      plan_label: 'as recommended',
      cost_diff_usd: 0,
      cost_diff_pct: 0,
      risk_count: 0,
      max_severity: null,
      manager: { full_name: 'Sara M.' },
    });
  });

  it('a moved delivery: modified, with the cost difference and the risks of the plan', async () => {
    const { view, station } = await moved(plan);
    const { answer } = await decide15(view, station, 'approve');
    const [line] = await linesOf(answer.log_entry_ids);
    const { cost_diff, cost_diff_pct } = view.comparison!;
    const severities = view.risks.map((r) => r.severity);
    expect(line).toMatchObject({
      plan_label: 'modified',
      cost_diff_usd: cost_diff,
      cost_diff_pct,
      risk_count: view.risks.length,
      max_severity:
        (['high', 'medium', 'low'] as const).find((s) => severities.includes(s)) ?? null,
    });
  });

  it('a changed quantity: modified', async () => {
    const view = await edit(plan, quantityOf(plan));
    const { answer } = await decide15(view, stopsOf(plan)[0]!.station_id, 'approve');
    expect(await labelsOf(answer.log_entry_ids)).toEqual(['modified']);
  });

  it('a rejection: not dispatched, without a cost difference, also on an edited plan', async () => {
    const rejected = async (view: PlanView) => {
      const { answer } = await decide15(view, stopsOf(view)[0]!.station_id, 'reject');
      const [line] = await linesOf(answer.log_entry_ids);
      expect(line).toMatchObject({
        plan_label: 'not dispatched',
        cost_diff_usd: null,
        cost_diff_pct: null,
      });
    };
    await rejected(plan);
    const next = await startAgain();
    await rejected(await edit(next, reorderOf(next)));
  });

  it('a plan entry and the entries of its deliveries: the same label, the plan entry first', async () => {
    const all = async (view: PlanView, decision: 'approve_all' | 'reject_all') => {
      const { answer } = await decide16(view, decision);
      const lines = await linesOf(answer.log_entry_ids);
      expect(lines.map((l) => l.scope)).toEqual(['plan', ...stopsOf(view).map(() => 'action')]);
      expect(lines[0]!.station_id).toBeNull();
      return [...new Set(lines.map((l) => l.plan_label))];
    };
    expect(await all(plan, 'approve_all')).toEqual(['as recommended']);
    const next = await startAgain();
    expect(await all(await edit(next, reorderOf(next)), 'approve_all')).toEqual(['modified']);
    const last = await startAgain();
    expect(await all(await edit(last, reorderOf(last)), 'reject_all')).toEqual(['not dispatched']);
  });
});

describe('the new entries in full', () => {
  it('have the strict snapshots of the decision, not the short ones of the sample history', async () => {
    const { answer } = await decide16(plan, 'approve_all');
    const [whole, ...actions] = await linesOf(answer.log_entry_ids);
    DecidedPlanSnapshot.parse((await entry(whole!.entry_id)).final_version);
    for (const { entry_id } of actions)
      DecidedActionSnapshot.parse((await entry(entry_id)).final_version);
  });

  it('a stored snapshot with an unknown field is never sent: 500, and the cause is not in the answer', async () => {
    const { answer } = await decide15(plan, stopsOf(plan)[0]!.station_id, 'approve');
    const { rows } = await suite.db.query<{ id: string }>(
      `INSERT INTO decision_log_entry
       SELECT (jsonb_populate_record(e, jsonb_build_object('entry_id', gen_random_uuid(),
                'final_version', e.final_version || '{"secret": "x"}'))).*
         FROM decision_log_entry e WHERE entry_id = $1 RETURNING entry_id AS id`,
      [answer.log_entry_ids[0]],
    );
    const res = await suite
      .http()
      .get(`/api/v1/decisions/${rows[0]!.id}`)
      .set('Cookie', await suite.loginAs('manager'));
    expect([res.status, res.body.error.code]).toEqual([500, 'ERR-SYS-01']);
    expect(res.text).not.toContain('secret');
  });
});

describe('after a station and a manager get a new name', () => {
  const patch = async (path: string, body: object) => {
    const res = await suite
      .http()
      .patch(`/api/v1${path}`)
      .set(CSRF_HEADER, CSRF_VALUE)
      .set('Cookie', await suite.loginAs('admin'))
      .send(body);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  };

  it('the entry keeps the names of its moment; the search finds both', async () => {
    const stop = stopsOf(plan)[0]!;
    const { answer } = await decide15(plan, stop.station_id, 'approve');
    const [id] = answer.log_entry_ids;
    const lines = async () => (await list({ page_size: 200 })).items;
    const lineBefore = (await lines()).find((l) => l.entry_id === id)!;
    const entryBefore = await entry(id!);
    const manager = lineBefore.manager.id;
    const sample = (await list({ user: manager, to: '2026-10-31', page_size: 200 })).items;
    const finds = async (q: string) =>
      (await list({ q, page_size: 200 })).items.some((l) => l.entry_id === id);

    await patch(`/stations/${stop.station_id}`, { name: 'Renamed Corner' });
    await patch(`/users/${manager}`, { full_name: 'Salma Q.' });
    try {
      // The list and the full entry: the names of the decision.
      expect((await lines()).find((l) => l.entry_id === id)).toEqual(lineBefore);
      expect(await entry(id!)).toEqual(entryBefore);
      expect(entryBefore.final_version).toMatchObject({
        station_name: stop.station_name,
        manager_name: 'Sara M.',
      });
      // The search: the old names and the new ones.
      for (const q of [stop.station_name, 'Renamed Corner', 'Sara M.', 'Salma Q.'])
        expect(await finds(q), q).toBe(true);
      // The sample entries hold no manager name: they show the account's name of today.
      const now = (await list({ user: manager, to: '2026-10-31', page_size: 200 })).items;
      expect(now).toEqual(
        sample.map((l) => ({ ...l, manager: { id: manager, full_name: 'Salma Q.' } })),
      );
      expect((await entry(sample[0]!.entry_id)).manager.full_name).toBe('Salma Q.');
    } finally {
      await patch(`/stations/${stop.station_id}`, { name: stop.station_name });
      await patch(`/users/${manager}`, { full_name: 'Sara M.' });
    }
  });
});
