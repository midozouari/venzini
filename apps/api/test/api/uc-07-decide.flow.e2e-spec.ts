// P7 flow test of UC-07 "Review and approve" (Requirement Elicitation 10, UC-07; SRS FR-67 to FR-72, FR-77, FR-80 to FR-82, FR-79; SDD
// SEQ-05, SEQ-06, API-13, API-15, API-16, API-07, API-P3), step by step through the real API and PostgreSQL. The
// steps build on each other.
import { CSRF_HEADER, CSRF_VALUE, formatMessage, type PlanView } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { reorderOf, stopAt, stopsOf } from '../support/plan-bodies';
import { DAY, usePlanSuite } from '../support/plan-suite';

const { suite, generate, get, edit, postDecision, decide15, decide16, decidedWithoutEntry } =
  usePlanSuite();

const pending = (v: PlanView) => stopsOf(v).filter((s) => s.decision_status === 'pending');
const asDispatcher = async (method: 'get' | 'put', path: string, body?: object) => {
  const req = suite.http()[method](`/api/v1${path}`).set(CSRF_HEADER, CSRF_VALUE);
  return req.set('Cookie', await suite.loginAs('dispatcher')).send(body);
};
const trips = async () => (await asDispatcher('get', `/trips?day=${DAY}`)).body.items;

describe('UC-07 Review and approve: one by one, a rejection, then all', () => {
  let view: PlanView;
  let approved: string;
  let rejected: string;
  let seeded: string[];

  it('precondition: a draft plan; nothing is final and no trip is listed (FR-71)', async () => {
    seeded = await decidedWithoutEntry();
    view = await generate();
    expect(pending(view)).toHaveLength(stopsOf(view).length);
    expect(await trips()).toEqual([]);
  });

  it('only the manager decides (FR-03)', async () => {
    const body = { decision: 'approve_all', expected_version: view.plan.version };
    for (const role of ['dispatcher', 'admin'] as const)
      expect((await postDecision(view.plan.plan_id, null, body, role)).status).toBe(403);
  });

  it('the manager approves one delivery (FR-69)', async () => {
    approved = stopsOf(view).at(-1)!.station_id;
    ({ view } = await decide15(view, approved, 'approve'));
    expect([view.plan.status, stopAt(view, approved)!.decision_status]).toEqual([
      'partly_decided',
      'approved',
    ]);
  });

  it('rejects another, with a note: a new plan without it, and what became of the approval (FR-82)', async () => {
    const before = view;
    rejected = stopsOf(view)[0]!.station_id;
    const step = await decide15(view, rejected, 'reject', 'Station closed for works.');
    view = step.view;
    const replan = step.answer.replan!;
    expect(replan.previous_plan_id).toBe(before.plan.plan_id);
    expect(replan.not_dispatched.station_id).toBe(rejected);
    expect(view.unserved.filter((u) => u.station_id === rejected).map((u) => u.reason)).toContain(
      'Not dispatched: the manager rejected this delivery.',
    );
    // The approval of before is kept, back to pending, or named as lost: never silent.
    const { kept_approved, returned_to_pending, no_longer_served } = replan;
    expect([...kept_approved, ...returned_to_pending, ...no_longer_served]).toHaveLength(1);
  });

  it('adjusts the plan before the last decision (FR-81), and reads the plan again', async () => {
    view = await edit(view, reorderOf(view));
    expect((await get(`?day=${DAY}`)).body).toEqual(view);
    expect([view.plan.kind, view.plan.status]).toEqual(['edited', 'partly_decided']);
  });

  it('approves all the others: the plan is decided, with one entry each and one for the plan (FR-80)', async () => {
    const left = pending(view).length;
    const { answer, view: closed } = await decide16(view, 'approve_all');
    expect([answer.decided_actions, answer.log_entry_ids.length]).toEqual([left, left + 1]);
    expect([closed.plan.status, answer.resources_locked]).toEqual(['decided', true]);
    expect(pending(closed)).toEqual([]);
    view = closed;
  });

  it('the dispatcher can no longer change the resources of the day (BR-30)', async () => {
    expect((await asDispatcher('get', `/resources/${DAY}`)).body.locked).toBe(true);
    const res = await asDispatcher('put', `/resources/${DAY}`, {
      tankers: [{ tanker_id: 'T-01', available: false }],
      drivers: [],
      stock: [],
    });
    expect([res.status, res.body.error]).toEqual([
      409,
      { code: 'ERR-VAL-04', message: formatMessage('ERR-VAL-04', { day: '03 Nov 2026' }) },
    ]);
  });

  it('the dispatcher sees the approved trips (FR-79)', async () => {
    const listed: { route_id: string }[] = await trips();
    expect(listed.map((t) => t.route_id)).toEqual(view.routes.map((r) => r.route_id));
  });

  it('no decided delivery is without its entry (FR-71)', async () => {
    expect(await decidedWithoutEntry()).toEqual(seeded);
  });
});
