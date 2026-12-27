// P7 Build 4a: decisions at the same moment as other writes (NFR-26, SDD 5.10.3, 8.3), through HTTP and PostgreSQL. The
// order is forced as in plan-edits-races.e2e-spec.ts, except in the 50 rounds, which nothing helps.
import type { PlanView } from '@venzini/contracts';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sendInOrder } from '../support/day-lock';
import { reorderOf, stopAt, stopsOf } from '../support/plan-bodies';
import { DAY, usePlanSuite } from '../support/plan-suite';
import { resetRateLimits } from '../support/test-app';

const {
  suite,
  solver,
  startAgain,
  planOf,
  get,
  byId,
  everyRow,
  postEdit,
  postDecision,
  anotherManager,
  putResources,
} = usePlanSuite({ reuse: true, audit: true });

type Answer = Awaited<ReturnType<typeof postDecision>>;
const outcome = (res: Answer) => [
  res.status,
  (res.body as { error?: { code: string } }).error?.code,
];
const OK = [200, undefined];
const CHANGED = [409, 'ERR-API-03'];
const DECIDED = [409, 'ERR-VAL-04'];

let other: { cookie: string; id: string };
beforeAll(async () => {
  other = await anotherManager('second.manager');
});

let plan: PlanView;
beforeEach(async () => {
  plan = await startAgain();
});

const inOrder = (...requests: (() => Promise<Answer>)[]) => sendInOrder(suite, DAY, requests);
const stop = (v: PlanView, n: number, decision: string, as?: { cookie: string }) => () =>
  postDecision(
    v.plan.plan_id,
    stopsOf(v)[n]!.stop_id,
    { decision, expected_version: v.plan.version },
    as,
  );
const all = (v: PlanView, decision: string, as?: { cookie: string }) => () =>
  postDecision(v.plan.plan_id, null, { decision, expected_version: v.plan.version }, as);
const move = (v: PlanView) => () =>
  postEdit(v.plan.plan_id, { ...reorderOf(v), expected_version: v.plan.version });
const saveStock = (stock_l: number) =>
  putResources(DAY, { stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l }] });

const current = async () => (await get(`?day=${DAY}`)).body as PlanView;
/** How the day stands: its plan, the entries of its plans and the lock. */
const state = async (planId: string) => {
  const { rows } = await suite.db.query<{ entries: number; locked: boolean; versions: number }>(
    `SELECT (SELECT count(*)::int FROM decision_log_entry WHERE plan_id = $1) AS entries,
            (SELECT locked FROM resource_version WHERE delivery_day = $2
              ORDER BY version_no DESC LIMIT 1) AS locked,
            (SELECT count(*)::int FROM resource_version WHERE delivery_day = $2) AS versions`,
    [planId, DAY],
  );
  return rows[0]!;
};

/** The repeated rounds take about 15 s alone, and over 30 s when every API test file runs together. */
const REPEATED = 120_000;

describe('two managers at the same moment: the first wins, the second is told', () => {
  it.each([
    ['the same delivery, approved twice', 0, 'approve'],
    ['two different deliveries', 1, 'approve'],
  ] as const)('%s', async (_, second, decision) => {
    const answers = await inOrder(stop(plan, 0, 'approve'), stop(plan, second, decision, other));
    expect(answers.map(outcome)).toEqual([OK, CHANGED]);
    const now = await current();
    expect(stopsOf(now).filter((s) => s.decision_status !== 'pending')).toHaveLength(1);
    expect([now.plan.version, (await state(plan.plan.plan_id)).entries]).toEqual([2, 1]);
  });

  it('the loser reads the plan again and decides: both are stored, each by its manager', async () => {
    await inOrder(stop(plan, 0, 'approve'), stop(plan, 1, 'approve', other));
    expect(outcome(await stop(await current(), 1, 'approve', other)())).toEqual(OK);
    const { rows } = await suite.db.query(
      'SELECT user_id FROM decision_log_entry WHERE plan_id = $1 AND user_id = $2',
      [plan.plan.plan_id, other.id],
    );
    expect(rows).toHaveLength(1);
  });

  it('approve all and reject all', async () => {
    const answers = await inOrder(all(plan, 'approve_all'), all(plan, 'reject_all', other));
    expect(answers.map(outcome)).toEqual([OK, DECIDED]);
    expect(new Set(stopsOf(await current()).map((s) => s.decision_status))).toEqual(
      new Set(['approved']),
    );
    expect((await state(plan.plan.plan_id)).entries).toBe(stopsOf(plan).length + 1);
  });

  it(
    '20 times without any help: always exactly one',
    async () => {
      // A move changes the order of the deliveries, so they are not taken by position.
      const nextPending = (view: PlanView) =>
        stopsOf(view).findIndex((s) => s.decision_status === 'pending');
      for (let i = 0; i < 10; i++) {
        resetRateLimits(suite.app); // API-11 allows 6 a minute
        let view = await startAgain();
        const first = nextPending(view);
        const answers = await Promise.all([
          stop(view, first, 'approve')(),
          stop(view, first, 'approve', other)(),
        ]);
        expect(answers.map((a) => a.status).sort((a, b) => a - b)).toEqual([200, 409]);
        view = await current();
        const two = await Promise.all([
          move(view)(),
          stop(view, nextPending(view), 'approve', other)(),
        ]);
        expect(two.map((a) => a.status).sort((a, b) => a - b)).toEqual([200, 409]);
      }
    },
    REPEATED,
  );
});

describe('a decision and an edit', () => {
  it('approve first: the move is refused', async () => {
    const answers = await inOrder(stop(plan, 0, 'approve'), move(plan));
    expect(answers.map(outcome)).toEqual([OK, CHANGED]);
    expect((await current()).plan).toMatchObject({ kind: 'optimal', status: 'partly_decided' });
  });

  it('the move first: the approval of what was on screen before is refused', async () => {
    const answers = await inOrder(move(plan), stop(plan, 0, 'approve'));
    expect(answers.map(outcome)).toEqual([OK, CHANGED]);
    const now = await current();
    expect(now).toEqual(answers[0]!.body);
    expect((await state(plan.plan.plan_id)).entries).toBe(0);
  });
});

describe('a rejection, whose new plan is calculated outside the transaction', () => {
  it.each([
    ['an approval', () => stop(plan, 1, 'approve', other), CHANGED],
    ['a move', () => move(plan), CHANGED],
    ['approve all', () => all(plan, 'approve_all', other), DECIDED],
  ])(
    '%s saved during the calculation: the rejection is refused, nothing is lost',
    async (_, by, refusal) => {
      let first: Answer | undefined;
      let rows: object | undefined;
      solver.during = async () => {
        first = await by()();
        rows = await everyRow();
      };
      const late = await stop(plan, 0, 'reject')();
      expect(outcome(first!)).toEqual(OK);
      expect(outcome(late)).toEqual(refusal);
      // What was saved meanwhile, its log entries included, is as it was; the rejection left nothing.
      expect(await everyRow()).toEqual(rows);
      const old = await byId(plan.plan.plan_id);
      expect(stopAt(old, stopsOf(plan)[0]!.station_id)!.decision_status).not.toBe('rejected');
    },
  );

  it('two managers reject at the same moment: one new plan, one entry', async () => {
    const answers = await Promise.all([
      stop(plan, 0, 'reject')(),
      stop(plan, 1, 'reject', other)(),
    ]);
    expect(answers.map((a) => a.status).sort((a, b) => a - b)).toEqual([200, 409]);
    expect((await state(plan.plan.plan_id)).entries).toBe(1);
    const { rows } = await suite.db.query('SELECT plan_id FROM plan WHERE parent_plan_id = $1', [
      plan.plan.plan_id,
    ]);
    expect(rows).toHaveLength(1);
  });
});

describe('approve all and new resources (SDD 8.3)', () => {
  it('approve all first: the save is refused', async () => {
    const answers = await inOrder(all(plan, 'approve_all'), () => saveStock(29_998));
    expect(answers.map(outcome)).toEqual([OK, DECIDED]);
  });

  it('the save first: both are stored, and it is the new version that is locked', async () => {
    const answers = await inOrder(() => saveStock(29_999), all(plan, 'approve_all'));
    expect(answers.map(outcome)).toEqual([OK, OK]);
    const { rows } = await suite.db.query(
      'SELECT resource_version_id FROM resource_version WHERE delivery_day = $1 AND locked',
      [DAY],
    );
    expect(rows).toEqual([{ resource_version_id: answers[0]!.body.resource_version_id }]);
  });

  it(
    '50 times without any help: never a save after the lock, never half a decision',
    async () => {
      for (let i = 0; i < 50; i++) {
        resetRateLimits(suite.app); // API-11 allows 6 a minute
        const view = await planOf(['ST001', 'ST006', 'ST016']);
        const { versions } = await state(view.plan.plan_id);
        // The two are started in turn, so each one is sometimes first.
        const requests = [all(view, 'approve_all'), () => saveStock(30_000 + i)];
        const answers = await Promise.all((i % 2 ? requests.reverse() : requests).map((r) => r()));
        const [decision, save] = i % 2 ? answers.reverse() : answers;
        expect(outcome(decision!)).toEqual(OK);
        expect([OK, DECIDED]).toContainEqual(outcome(save!));
        const saved = save!.status === 200;
        expect(await state(view.plan.plan_id)).toEqual({
          entries: 4,
          locked: true,
          versions: versions + (saved ? 1 : 0),
        });
        expect((await saveStock(40_000 + i)).status).toBe(409);
      }
    },
    REPEATED,
  );
});
