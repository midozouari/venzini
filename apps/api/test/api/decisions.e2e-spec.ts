// P7 Build 4a: API-15 and API-16 (UC-07; SRS FR-69 to FR-71, FR-77, FR-80, FR-82, BR-21, BR-30; SDD 5.6.5, SEQ-05,
// SEQ-06) through HTTP and PostgreSQL: the decision table R1 to R9 of docs/phase-7-plan.md, the overload
// and the lock of the day. The states are in decision-states.e2e-spec.ts, the log entries in decision-log.e2e-spec.ts.
import { formatMessage, type PlanView } from '@venzini/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../../src/core/clock/clock';
import type { FixedClock } from '../../src/testing/fixed-clock';
import { quantityOf, reorderOf, stopAt, stopsOf } from '../support/plan-bodies';
import { DAY, usePlanSuite } from '../support/plan-suite';

const {
  suite,
  startAgain,
  planOf,
  get,
  edit,
  postEdit,
  postDecision,
  decide15,
  decide16,
  saveResources,
  send,
  refused,
  dayLocked,
  putResources,
} = usePlanSuite({ reuse: true, audit: true });

const FIVE = ['ST001', 'ST004', 'ST006', 'ST011', 'ST016'];
const DECIDED = formatMessage('ERR-VAL-04', { day: '03 Nov 2026' });

let plan: PlanView;
beforeEach(async () => {
  plan = await startAgain();
});

const tripsOf = async () => {
  const res = await suite
    .http()
    .get(`/api/v1/trips?day=${DAY}`)
    .set('Cookie', await suite.loginAs('dispatcher'));
  return (res.body.items as { route_id: string }[]).map((t) => t.route_id);
};
const entries = async (planId: string) =>
  (await suite.db.query('SELECT * FROM decision_log_entry WHERE plan_id = $1', [planId])).rows;

const KINDS = ['approve', 'reject', 'approve_all', 'reject_all'] as const;
describe('decision table: the refusals change no table', () => {
  it.each(KINDS)('R1 %s: another version or a replaced plan → 409 ERR-API-03', async (kind) => {
    await refused(() => send(plan, kind, undefined, 99), 409, 'ERR-API-03');
    await edit(plan, reorderOf(plan)); // the first edit is a new plan
    await refused(() => send(plan, kind), 409, 'ERR-API-03');
  });

  it.each(KINDS)('R2 %s: the plan is decided → 409 ERR-VAL-04', async (kind) => {
    const { view } = await decide16(plan, 'approve_all');
    await refused(() => send(view, kind), 409, 'ERR-VAL-04', DECIDED);
  });

  it.each(['approve', 'reject'] as const)(
    'R3 %s: the delivery is already approved → 409 ERR-VAL-04',
    async (kind) => {
      const [first] = stopsOf(plan);
      const { view } = await decide15(plan, first!.station_id, 'approve');
      await refused(() => send(view, kind, first!.stop_id), 409, 'ERR-VAL-04');
    },
  );

  it.each(['approve_all', 'reject_all'] as const)(
    'R3 %s: a plan without any delivery → 409 ERR-VAL-04 with its own text; it stays a draft',
    async (kind) => {
      const empty = await planOf([]);
      expect([empty.routes, empty.plan.status]).toEqual([[], 'draft']);
      const text = 'This plan has no delivery to decide.';
      await refused(() => send(empty, kind), 409, 'ERR-VAL-04', text);
      expect(await dayLocked()).toBe(false);
    },
  );

  it('R7 no plan possible without the station → 422 ERR-PLAN-03, not rejected', async () => {
    const { rows } = await suite.db.query<{ driver_id: string; available: boolean }>(
      'SELECT driver_id, available FROM driver_availability WHERE resource_version_id = $1',
      [plan.plan.resource_version_id],
    );
    await saveResources(DAY, { drivers: rows.map((d) => ({ ...d, available: false })) });
    await refused(() => send(plan, 'reject'), 422, 'ERR-PLAN-03');
    await saveResources(DAY, { drivers: rows });
  });

  it('an unknown plan or delivery → 404 ERR-API-01', async () => {
    await refused(() => send(plan, 'approve', 'S-9999'), 404, 'ERR-API-01');
    const other = { ...plan, plan: { ...plan.plan, plan_id: 'PL-9999' } };
    for (const kind of KINDS) await refused(() => send(other, kind), 404, 'ERR-API-01');
  });

  it('without the CSRF header, and as another role: refused', async () => {
    const body = { decision: 'approve_all', expected_version: 1 };
    const path = `/api/v1/plans/${plan.plan.plan_id}`;
    for (const url of [`${path}/decision`, `${path}/stops/${stopsOf(plan)[0]!.stop_id}/decision`]) {
      const res = await suite
        .http()
        .post(url)
        .set('Cookie', await suite.loginAs('manager'))
        .send(body);
      expect([res.status, res.body.error.code]).toEqual([403, 'ERR-AUTH-06']);
    }
    for (const role of ['dispatcher', 'admin'] as const)
      await refused(() => postDecision(plan.plan.plan_id, null, body, role), 403, 'ERR-AUTH-04');
  });
});

describe('decision table: the decisions', () => {
  it('R5 approve: one approved, one entry, version + 1, nothing else moves', async () => {
    const [first] = stopsOf(plan);
    const { answer, view } = await decide15(plan, first!.station_id, 'approve');
    expect(answer).toEqual({
      stop: { stop_id: first!.stop_id, decision_status: 'approved' },
      plan: { plan_id: plan.plan.plan_id, status: 'partly_decided', version: 2 },
      replan: null,
      log_entry_ids: [expect.any(String)],
    });
    const expected = structuredClone(plan);
    Object.assign(expected.plan, { status: 'partly_decided', version: 2 });
    stopAt(expected, first!.station_id)!.decision_status = 'approved';
    expect(view).toEqual(expected);
    expect((await entries(plan.plan.plan_id)).map((e) => e.entry_id)).toEqual(answer.log_entry_ids);
    expect([await dayLocked(), await tripsOf()]).toEqual([false, []]);
  });

  it('R6 reject: a new plan without the station, one entry on the old plan', async () => {
    const [first] = stopsOf(plan);
    const { answer, view } = await decide15(plan, first!.station_id, 'reject');
    expect(answer.stop).toEqual({ stop_id: first!.stop_id, decision_status: 'rejected' });
    expect(answer.plan).toEqual({
      plan_id: view.plan.plan_id,
      status: 'partly_decided',
      version: 1,
    });
    expect(view.plan.parent_plan_id).toBe(plan.plan.plan_id);
    expect(stopAt(view, first!.station_id)).toBeUndefined();
    const [entry, ...more] = await entries(plan.plan.plan_id);
    expect([entry.stop_id, entry.decision, more]).toEqual([first!.stop_id, 'rejected', []]);
    expect(await entries(view.plan.plan_id)).toEqual([]);
  });

  it('R9 approve all on a 5-action plan: 5 approved, 6 entries, locked, trips listed (AC-14)', async () => {
    const five = await planOf(FIVE);
    const { answer, view } = await decide16(five, 'approve_all');
    expect(answer).toMatchObject({
      plan: { plan_id: five.plan.plan_id, status: 'decided', version: 2 },
      decided_actions: 5,
      resources_locked: true,
    });
    expect(stopsOf(view).map((s) => s.decision_status)).toEqual(Array(5).fill('approved'));
    const stored = await entries(five.plan.plan_id);
    expect(stored.map((e) => e.scope).sort((a, b) => a.localeCompare(b))).toEqual([
      ...Array(5).fill('action'),
      'plan',
    ]);
    expect(new Set(stored.map((e) => e.entry_id))).toEqual(new Set(answer.log_entry_ids));
    expect(answer.log_entry_ids).toHaveLength(6);

    expect(await dayLocked()).toBe(true);
    const save = await putResources(DAY, { tankers: [{ tanker_id: 'T-01', available: false }] });
    expect([save.status, save.body.error.message]).toEqual([409, DECIDED]);
    expect(await tripsOf()).toEqual(five.routes.map((r) => r.route_id));
  });

  it('R9 approve all after some decisions: only the pending ones, the others keep their moment', async () => {
    const five = await planOf(FIVE);
    const { answer: first, view: one } = await decide15(five, FIVE[0]!, 'approve');
    const clock = suite.app.get<FixedClock>(Clock);
    const start = clock.now();
    clock.advance(5);
    try {
      const { answer } = await decide16(one, 'approve_all');
      expect([answer.decided_actions, answer.log_entry_ids.length]).toEqual([4, 5]);
      const later = clock.now();
      const { rows } = await suite.db.query<{ station_id: string; decided_at: Date }>(
        'SELECT station_id, decided_at FROM stop WHERE plan_id = $1 ORDER BY station_id',
        [five.plan.plan_id],
      );
      expect(rows).toEqual(
        FIVE.map((station_id, i) => ({ station_id, decided_at: i === 0 ? start : later })),
      );
      const logged = await entries(five.plan.plan_id);
      expect(new Map(logged.map((e) => [e.entry_id, e.decided_at]))).toEqual(
        new Map([
          [first.log_entry_ids[0], start],
          ...answer.log_entry_ids.map((id) => [id, later] as const),
        ]),
      );
    } finally {
      clock.set(start);
    }
  });

  it('R9 reject all: decided and locked, no new plan, no trips', async () => {
    const { answer, view } = await decide16(plan, 'reject_all');
    expect(answer).toMatchObject({
      plan: { plan_id: plan.plan.plan_id, status: 'decided', version: 2 },
      decided_actions: stopsOf(plan).length,
      resources_locked: true,
    });
    expect(new Set(stopsOf(view).map((s) => s.decision_status))).toEqual(new Set(['rejected']));
    expect(await entries(plan.plan.plan_id)).toHaveLength(stopsOf(plan).length + 1);
    expect([await dayLocked(), await tripsOf()]).toEqual([true, []]);
  });

  it('reject all after an approval: only the trip of the approved delivery is dispatched', async () => {
    const [first] = stopsOf(plan);
    const { view } = await decide15(plan, first!.station_id, 'approve');
    const { view: closed } = await decide16(view, 'reject_all');
    expect(stopAt(closed, first!.station_id)!.decision_status).toBe('approved');
    expect(await tripsOf()).toEqual([plan.routes[0]!.route_id]);
  });

  it('everything rejected one by one: the last one closes the day, with no trips (FR-82)', async () => {
    let view = await planOf(FIVE);
    const ids: string[] = [];
    while (stopsOf(view).length > 0) {
      expect([view.plan.status === 'decided', await dayLocked()]).toEqual([false, false]);
      const step = await decide15(view, stopsOf(view)[0]!.station_id, 'reject');
      ids.push(...step.answer.log_entry_ids);
      view = step.view;
    }
    expect([ids.length, view.routes, view.plan.status]).toEqual([5, [], 'decided']);
    expect([await dayLocked(), await tripsOf()]).toEqual([true, []]);
    expect(
      (await putResources(DAY, { tankers: [{ tanker_id: 'T-01', available: false }] })).status,
    ).toBe(409);
    expect((await get(`?day=${DAY}`)).body).toEqual(view);
  });

  it('approved one by one: the last one closes the day', async () => {
    let view = await planOf(FIVE);
    for (const station of FIVE) {
      expect(await dayLocked()).toBe(false);
      ({ view } = await decide15(view, station, 'approve'));
    }
    expect([view.plan.status, view.plan.version, await dayLocked()]).toEqual(['decided', 6, true]);
    expect(await tripsOf()).toHaveLength(view.routes.length);
  });

  it('a plan made before its inputs were kept can be decided, not edited (Q5)', async () => {
    const [first] = stopsOf(plan);
    await suite.db.query('UPDATE plan SET inputs = NULL WHERE plan_id = $1', [plan.plan.plan_id]);
    await refused(
      () => postEdit(plan.plan.plan_id, { ...quantityOf(plan), expected_version: 1 }),
      422,
      'ERR-PLAN-03',
    );
    const { view } = await decide15(plan, first!.station_id, 'approve');
    const { view: next } = await decide15(view, stopsOf(view)[1]!.station_id, 'reject');
    expect(next.plan.status).toBe('partly_decided');
  });
});

describe('R4, R5, R8: an overload of 1 L (FR-77, BR-21, Q3)', () => {
  /** A plan where one trip of a tanker with two trips carries exactly 1 L more than its capacity. */
  async function overloaded(): Promise<{ view: PlanView; tanker: string }> {
    const litresOf = (s: PlanView['routes'][number]['stops'][number]) =>
      s.quantities.reduce((sum, q) => sum + q.final_l, 0);
    for (const to of plan.routes.filter((r) =>
      plan.routes.some((o) => o !== r && o.tanker_id === r.tanker_id),
    ))
      for (const from of plan.routes.filter(
        (r) => r.tanker_id !== to.tanker_id && r.home_warehouse_id === to.home_warehouse_id,
      ))
        for (const s of from.stops) {
          const less = to.load.assigned_l + litresOf(s) - to.load.capacity_l - 1;
          const fuel = s.quantities.find((q) => q.final_l > less);
          if (less < 0 || !fuel) continue;
          const next = await edit(await startAgain(), {
            kind: 'quantity',
            stop_id: stopAt(await current(), s.station_id)!.stop_id,
            fuel_type_id: fuel.fuel_type_id,
            litres: fuel.final_l - less,
          });
          const target = next.routes.find(
            (r) => r.tanker_id === to.tanker_id && r.trip_no === to.trip_no,
          );
          const moved = stopAt(next, s.station_id)!;
          if (target?.load.assigned_l !== to.load.assigned_l || target.stops.includes(moved))
            continue;
          const view = await edit(next, {
            kind: 'move',
            stop_id: moved.stop_id,
            to_route_id: target.route_id,
            position: 1,
          });
          return { view, tanker: to.tanker_id };
        }
    throw new Error('No move of the plan gives an overload of 1 L');
  }
  const current = async () => (await get(`?day=${DAY}`)).body as PlanView;

  it('blocks both trips of the tanker and approve all; other tankers can be approved', async () => {
    const { view, tanker } = await overloaded();
    const trips = view.routes.filter((r) => r.tanker_id === tanker);
    expect(trips).toHaveLength(2);
    const over = trips.find((r) => r.load.assigned_l > r.load.capacity_l)!;
    expect(over.load.assigned_l).toBe(over.load.capacity_l + 1);
    const risk = view.risks.find((r) => r.type === 'RISK-01')!;
    expect(view.risks.filter((r) => r.blocks_approval)).toEqual([risk]);

    // The refusal says what the risk says.
    for (const trip of trips)
      for (const s of trip.stops)
        await refused(() => send(view, 'approve', s.stop_id), 409, 'ERR-PLAN-04', risk.reason);
    await refused(() => send(view, 'approve_all'), 409, 'ERR-PLAN-04', risk.reason);

    let next = view;
    for (const s of view.routes.filter((r) => r.tanker_id !== tanker).flatMap((r) => r.stops))
      ({ view: next } = await decide15(next, s.station_id, 'approve'));
    expect(next.plan.status).toBe('partly_decided');
    await refused(() => send(next, 'approve_all'), 409, 'ERR-PLAN-04');

    // Rejecting is never blocked, and the new optimal plan has no overload.
    const { view: after } = await decide15(next, over.stops[0]!.station_id, 'reject');
    expect(after.approval_blocked).toBe(false);
  });

  it('reject all is not blocked', async () => {
    const { view } = await overloaded();
    expect((await decide16(view, 'reject_all')).answer.plan.status).toBe('decided');
  });
});
