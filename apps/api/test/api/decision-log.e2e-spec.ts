// P7 Build 4a: the entries API-15 and API-16 write (FR-72, FR-80, AI-07, AI-18, TBL-24, ADR-08), and what happens
// when they cannot be written (FR-71, TC-REL-02, ERR-SYS-04), through HTTP and PostgreSQL.
import {
  CORRELATION_HEADER,
  CSRF_HEADER,
  CSRF_VALUE,
  DecidedActionSnapshot,
  formatMessage,
  type PlanView,
} from '@venzini/contracts';
import { Client } from 'pg';
import { beforeEach, describe, expect, it } from 'vitest';
import { NewLogEntry } from '../../src/decision/decision-log.repository';
import { quantityOf, reorderOf, stopAt, stopsOf } from '../support/plan-bodies';
import { usePlanSuite } from '../support/plan-suite';

const logLines: string[] = [];
const { suite, startAgain, planOf, edit, postDecision, decide15, decide16, everyRow } =
  usePlanSuite({ reuse: true, audit: true, logLines });

const FIVE = ['ST001', 'ST004', 'ST006', 'ST011', 'ST016'];
const MANAGER = 'Sara M.';

let plan: PlanView;
beforeEach(async () => {
  plan = await startAgain();
});

type Row = Record<string, unknown> & {
  original_recommendation: Record<string, unknown>;
  final_version: Record<string, unknown>;
};
const entryOf = async (id: string) =>
  (await suite.db.query<Row>('SELECT * FROM decision_log_entry WHERE entry_id = $1', [id]))
    .rows[0]!;
const entriesOf = (ids: readonly string[]) => Promise.all(ids.map(entryOf));

describe('what an entry says', () => {
  it('approved as recommended: every column', async () => {
    const [first] = stopsOf(plan);
    const route = plan.routes[0]!;
    const { answer } = await decide15(plan, first!.station_id, 'approve', 'Call before arrival.');
    const e = await entryOf(answer.log_entry_ids[0]!);
    const { rows } = await suite.db.query(
      `SELECT data_version, model_versions FROM plan WHERE plan_id = $1`,
      [plan.plan.plan_id],
    );
    expect(e).toMatchObject({
      decided_at: new Date('2026-11-02T07:00:00.000Z'),
      scope: 'action',
      plan_id: plan.plan.plan_id,
      stop_id: first!.stop_id,
      station_id: first!.station_id,
      decision: 'approved',
      was_edited: false,
      edits: [],
      risks_shown: [],
      cost_diff_pct: '0.0',
      note: 'Call before arrival.',
      input_versions: {
        resource_version: plan.plan.resource_version_id,
        data_version: rows[0].data_version,
        ...rows[0].model_versions,
      },
    });
    expect(Object.keys(e['input_versions'] as object)).toHaveLength(7);
    expect([Number(e['cost_optimal']), Number(e['cost_final'])]).toEqual([
      plan.plan.totals.cost_usd,
      plan.plan.totals.cost_usd,
    ]);
    const final = DecidedActionSnapshot.parse(e.final_version);
    expect(final).toMatchObject({
      station_name: first!.station_name,
      tanker_id: route.tanker_id,
      tanker_capacity_l: route.load.capacity_l,
      driver_name: route.driver.full_name,
      est_arrival: first!.est_arrival,
      manager_name: MANAGER,
      risk_level: first!.risk_level,
      reason: first!.reason,
    });
    const { manager_name: _name, ...asDecided } = final;
    expect(e.original_recommendation).toEqual(asDecided);
  });

  it('an edited plan: the recommendation, the edits, the risks and the cost difference', async () => {
    let view = await edit(plan, reorderOf(plan));
    view = await edit(view, reorderOf(view));
    view = await edit(view, reorderOf(view));
    const moved = view.routes.find((r) => r.stops.length > 1)!.stops[0]!;
    const { answer } = await decide15(view, moved.station_id, 'approve');
    const e = await entryOf(answer.log_entry_ids[0]!);
    expect(e['was_edited']).toBe(true);
    const edits = e['edits'] as { summary: string; kind: string; before: object; after: object }[];
    expect(edits.map((x) => x.kind)).toEqual(['reorder', 'reorder', 'reorder']);
    for (const x of edits) {
      expect(x.summary).toMatch(/^Moved ST\d+ to stop 2 on tanker T-\d+\.$/);
      expect(x.before).not.toEqual(x.after);
    }
    expect(e['risks_shown']).toEqual(
      view.risks.map(({ type, severity, reason }) => ({ type, severity, reason })),
    );
    expect(view.risks.length).toBeGreaterThan(0);
    const { cost_optimal, cost_new, cost_diff_pct } = view.comparison!;
    expect(['cost_optimal', 'cost_final', 'cost_diff_pct'].map((k) => Number(e[k]))).toEqual([
      cost_optimal,
      cost_new,
      cost_diff_pct,
    ]);
    const before = stopAt(plan, moved.station_id)!;
    expect(e.original_recommendation).toMatchObject({
      plan_id: plan.plan.plan_id,
      stop_order: before.stop_order,
      est_arrival: before.est_arrival,
    });
    expect(e.final_version).toMatchObject({
      plan_id: view.plan.plan_id,
      stop_order: moved.stop_order,
      est_arrival: moved.est_arrival,
    });
  });

  it('litres set by the manager: a change, with the litres of the system beside them (AI-07)', async () => {
    const [first] = stopsOf(plan);
    const { fuel_type_id, recommended_l } = first!.quantities[0]!;
    let view = await edit(plan, quantityOf(plan));
    // Route edits taken back by a reset are not in force; the litres still are (Q4).
    view = await edit(view, reorderOf(view));
    view = await edit(view, { kind: 'reset' });
    const { answer } = await decide15(view, first!.station_id, 'approve');
    const e = await entryOf(answer.log_entry_ids[0]!);
    expect(e['was_edited']).toBe(true);
    expect((e['edits'] as { summary: string }[]).map((x) => x.summary)).toEqual([
      expect.stringMatching(new RegExp(`^Set ${first!.station_id} .+ to [\\d,]+ L\\.$`)),
    ]);
    const litres = (s: Record<string, unknown>) =>
      (s['quantities'] as { fuel_type_id: string; litres: number }[]).find(
        (q) => q.fuel_type_id === fuel_type_id,
      )!.litres;
    expect([litres(e.original_recommendation), litres(e.final_version)]).toEqual([
      recommended_l,
      recommended_l - 1,
    ]);
  });

  it('a rejection: the delivery as it was, not dispatched, no cost difference', async () => {
    const [first] = stopsOf(plan);
    const { answer } = await decide15(plan, first!.station_id, 'reject', 'Station closed.');
    expect(await entryOf(answer.log_entry_ids[0]!)).toMatchObject({
      plan_id: plan.plan.plan_id,
      stop_id: first!.stop_id,
      decision: 'rejected',
      cost_diff_pct: null,
      note: 'Station closed.',
      final_version: { station_id: first!.station_id, stop_order: first!.stop_order },
    });
  });

  it('the whole plan: one entry more, with the totals, each trip and each decision', async () => {
    const { view } = await decide15(plan, stopsOf(plan)[0]!.station_id, 'approve');
    const { answer } = await decide16(view, 'reject_all');
    const rows = await entriesOf(answer.log_entry_ids);
    const whole = rows.find((r) => r['scope'] === 'plan')!;
    expect(whole).toMatchObject({ stop_id: null, station_id: null, decision: 'rejected' });
    expect(whole.final_version).toMatchObject({
      routes: plan.routes.length,
      stops: stopsOf(plan).length,
      total_litres: plan.plan.totals.litres,
      total_cost_usd: plan.plan.totals.cost_usd,
      manager_name: MANAGER,
    });
    const statuses = (
      whole.final_version['trips'] as { stops: { decision_status: string }[] }[]
    ).flatMap((t) => t.stops.map((s) => s.decision_status));
    expect(statuses.filter((s) => s === 'approved')).toHaveLength(1);
    expect(statuses).toHaveLength(stopsOf(plan).length);
  });

  it('carries the correlation ID of its request (SDD 5.5.5)', async () => {
    const res = await suite
      .http()
      .post(`/api/v1/plans/${plan.plan.plan_id}/decision`)
      .set(CSRF_HEADER, CSRF_VALUE)
      .set(CORRELATION_HEADER, 'decision-test-1')
      .set('Cookie', await suite.loginAs('manager'))
      .send({ decision: 'approve_all', expected_version: 1 });
    expect(res.headers[CORRELATION_HEADER.toLowerCase()]).toBe('decision-test-1');
    const rows = await entriesOf(res.body.log_entry_ids);
    expect(new Set(rows.map((r) => r['correlation_id']))).toEqual(new Set(['decision-test-1']));
  });

  it('can be read alone: the station, the driver and the manager renamed afterwards', async () => {
    const view = await edit(plan, reorderOf(plan));
    const station = view.routes.find((r) => r.stops.length > 1)!.stops[0]!;
    const { answer } = await decide16(view, 'approve_all');
    const before = await entriesOf(answer.log_entry_ids);
    await suite.db.query('BEGIN');
    await suite.db.query(`UPDATE station SET name = 'New Name ' || station_id`);
    await suite.db.query(`UPDATE driver SET full_name = 'New Driver'`);
    await suite.db.query(`UPDATE app_user SET full_name = 'New Manager'`);
    await suite.db.query(`UPDATE warehouse SET name = 'New Depot'`);
    const after = await entriesOf(answer.log_entry_ids);
    await suite.db.query('ROLLBACK');
    expect(after).toEqual(before);
    const text = JSON.stringify(after);
    expect(text).not.toMatch(/New (Name|Driver|Manager|Depot)/);
    for (const name of [
      station.station_name,
      MANAGER,
      ...view.routes.map((r) => r.driver.full_name),
    ])
      expect(text).toContain(name);
  });
});

describe('the delivery window of an entry (FR-72)', () => {
  type Window = { window_open: string; window_close: string };
  const setWindow = async (station: string, window: Window) => {
    const res = await suite
      .http()
      .patch(`/api/v1/stations/${station}`)
      .set(CSRF_HEADER, CSRF_VALUE)
      .set('Cookie', await suite.loginAs('admin'))
      .send(window);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  };
  const windowOf = async (station: string): Promise<Window> =>
    (
      await suite.db.query<Window>(
        `SELECT to_char(window_open, 'HH24:MI') AS window_open,
                to_char(window_close, 'HH24:MI') AS window_close FROM station WHERE station_id = $1`,
        [station],
      )
    ).rows[0]!;
  const TODAY: Window = { window_open: '05:15', window_close: '23:45' };

  /** Decides the first delivery after its station got another window; the windows its entry shows. */
  async function decidedAfterChange(decision: 'approve' | 'reject') {
    const { station_id } = stopsOf(plan)[0]!;
    const before = await windowOf(station_id);
    expect(before).not.toEqual(TODAY);
    await setWindow(station_id, TODAY);
    try {
      const { answer } = await decide15(plan, station_id, decision);
      const { original_recommendation, final_version } = await entryOf(answer.log_entry_ids[0]!);
      return { before, original_recommendation, final_version };
    } finally {
      await setWindow(station_id, before);
    }
  }

  it.each(['approve', 'reject'] as const)(
    '%s after the station changed its window: the entry keeps the one of the plan',
    async (decision) => {
      const { before, ...entry } = await decidedAfterChange(decision);
      expect(entry).toMatchObject({ original_recommendation: before, final_version: before });
    },
  );

  it('a plan without stored inputs: the window at the moment of the decision', async () => {
    await suite.db.query('UPDATE plan SET inputs = NULL WHERE plan_id = $1', [plan.plan.plan_id]);
    const { before: _before, ...entry } = await decidedAfterChange('approve');
    expect(entry).toMatchObject({ original_recommendation: TODAY, final_version: TODAY });
  });
});

describe('the note (FR-72, SEC-P6-05)', () => {
  const send = (note: unknown) =>
    postDecision(plan.plan.plan_id, stopsOf(plan)[0]!.stop_id, {
      decision: 'approve',
      expected_version: 1,
      note,
    });

  it.each([
    ['a NUL character', 'closed\0', 'Note: contains a character that is not allowed'],
    ['501 characters', 'x'.repeat(501), undefined],
    ['a number', 5, undefined],
  ])('%s → 400 ERR-VAL-02 on the note, nothing stored', async (_, note, message) => {
    const rows = await everyRow();
    const res = await send(note);
    expect([res.status, res.body.error]).toMatchObject([
      400,
      { code: 'ERR-VAL-02', field: 'note', ...(message ? { message } : {}) },
    ]);
    expect(await everyRow()).toEqual(rows);
  });

  it.each([
    ['500 characters', 'é'.repeat(500)],
    ['markup and quotes, kept as plain text', `<b>'"; DROP TABLE plan; --</b>\n\\0 %s`],
  ])('%s: stored exactly', async (_, note) => {
    const res = await send(note);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await entryOf(res.body.log_entry_ids[0]))['note']).toBe(note);
  });

  it.each([
    ['spaces around it', '  Call before arrival.\n', 'Call before arrival.'],
    ['spaces inside it', 'gate  2', 'gate  2'],
    ['500 characters between spaces', ` ${'x'.repeat(500)} `, 'x'.repeat(500)],
    ['an empty one', '', null],
    ['only spaces, tabs and new lines', ' \t\n  ', null],
    ['left out', undefined, null],
  ])('%s: trimmed, and no note when nothing is left', async (_, note, stored) => {
    const res = await send(note);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await entryOf(res.body.log_entry_ids[0]))['note']).toBe(stored);
  });

  it('the note of a rejection too', async () => {
    const { answer } = await decide15(plan, stopsOf(plan)[0]!.station_id, 'reject', '   ');
    expect((await entryOf(answer.log_entry_ids[0]!))['note']).toBeNull();
  });
});

describe('an entry that cannot be written: nothing at all is stored (FR-71, TC-REL-02)', () => {
  const NOTE = 'Private note about Ali';
  /** The database refuses the entry of a station, or of the whole plan ('plan'). */
  async function failingOn(target: string, work: () => Promise<void>): Promise<void> {
    await suite.db.query(`
      CREATE FUNCTION test_log_full() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF coalesce(NEW.station_id, 'plan') = TG_ARGV[0] THEN RAISE EXCEPTION 'the log is full'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER test_log_full BEFORE INSERT ON decision_log_entry
        FOR EACH ROW EXECUTE FUNCTION test_log_full('${target}')`);
    try {
      await work();
    } finally {
      await suite.db.query('DROP FUNCTION test_log_full CASCADE');
    }
  }

  async function notSaved(send: () => ReturnType<typeof postDecision>): Promise<void> {
    const rows = await everyRow();
    const from = logLines.length;
    const res = await send();
    expect([res.status, res.body]).toEqual([
      500,
      { error: { code: 'ERR-SYS-04', message: formatMessage('ERR-SYS-04') } },
    ]);
    expect(await everyRow()).toEqual(rows);
    const lines = logLines.slice(from);
    const fatal = lines
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .filter((l) => l['level'] === 'fatal');
    expect(fatal).toMatchObject([{ code: 'ERR-SYS-04', err: expect.anything() }]);
    // The cause is in the log, but no person: neither the manager, nor a driver, nor the note.
    const { rows: people } = await suite.db.query<{ name: string }>(
      `SELECT full_name AS name FROM driver UNION SELECT full_name FROM app_user UNION SELECT login FROM app_user`,
    );
    const text = lines.join('\n');
    for (const { name } of people) expect(text).not.toContain(name);
    expect(text).not.toContain(NOTE);
  }

  it.each([
    ['the first', 0],
    ['a middle one', 2],
    ['the last (the plan)', 5],
  ])('approve all, %s of 6 entries', async (_, index) => {
    const five = await planOf(FIVE);
    const target = [...stopsOf(five).map((s) => s.station_id), 'plan'][index]!;
    const send = (decision: string) => () =>
      postDecision(five.plan.plan_id, null, { decision, expected_version: 1 });
    await failingOn(target, async () => {
      await notSaved(send('approve_all'));
      await notSaved(send('reject_all'));
    });
    expect((await decide16(five, 'approve_all')).answer.log_entry_ids).toHaveLength(6);
  });

  it.each(['approve', 'reject'] as const)('%s one, the new plan included', async (decision) => {
    const [first] = stopsOf(plan);
    const body = { decision, expected_version: 1, note: NOTE };
    await failingOn(first!.station_id, () =>
      notSaved(() => postDecision(plan.plan.plan_id, first!.stop_id, body)),
    );
    const { view } = await decide15(plan, first!.station_id, decision);
    expect(view.plan.status).toBe('partly_decided');
  });

  it('a CHECK that quotes the whole row: still no person in the log', async () => {
    const [first] = stopsOf(plan);
    await suite.db.query(
      'ALTER TABLE decision_log_entry ADD CONSTRAINT test_check CHECK (was_edited) NOT VALID',
    );
    try {
      const body = { decision: 'approve', expected_version: 1, note: NOTE };
      await notSaved(() => postDecision(plan.plan.plan_id, first!.stop_id, body));
    } finally {
      await suite.db.query('ALTER TABLE decision_log_entry DROP CONSTRAINT test_check');
    }
  });

  it('the lock of the resources fails: the decision is undone too', async () => {
    await suite.db.query(`
      CREATE FUNCTION test_no_lock() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'no lock'; END $$;
      CREATE TRIGGER test_no_lock BEFORE UPDATE ON resource_version
        FOR EACH ROW EXECUTE FUNCTION test_no_lock()`);
    try {
      const body = { decision: 'approve_all', expected_version: 1 };
      await notSaved(() => postDecision(plan.plan.plan_id, null, body));
    } finally {
      await suite.db.query('DROP FUNCTION test_no_lock CASCADE');
    }
  });

  it('an entry of a wrong shape is refused before it reaches the database', () => {
    expect(NewLogEntry.safeParse({ scope: 'action' }).success).toBe(false);
  });
});

describe('entries written by the API are append only (NFR-14, TC-SEC-07)', () => {
  it('UPDATE, DELETE and TRUNCATE are refused, as venzini_app and as the owner', async () => {
    const { answer } = await decide16(plan, 'approve_all');
    const id = answer.log_entry_ids[0]!;
    const before = (await everyRow())['decision_log_entry'];
    const app = new Client({ connectionString: suite.schema.appUrl });
    await app.connect();
    try {
      for (const [db, code] of [
        [app, '42501'], // no right
        [suite.db, '23001'], // the trigger
      ] as const)
        for (const sql of [
          `UPDATE decision_log_entry SET note = 'changed' WHERE entry_id = '${id}'`,
          `DELETE FROM decision_log_entry WHERE entry_id = '${id}'`,
          'TRUNCATE decision_log_entry',
          'TRUNCATE plan CASCADE',
        ])
          await expect(db.query(sql), sql).rejects.toMatchObject({ code });
    } finally {
      await app.end();
    }
    expect((await everyRow())['decision_log_entry']).toEqual(before);
  });
});
