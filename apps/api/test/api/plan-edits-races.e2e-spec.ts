// P7 Build 2: edits at the same moment as other writes (NFR-26, SDD 5.10.3), through HTTP and PostgreSQL. Each
// request of the app has its own connection of the pool. The order is forced: another connection holds the day
// lock until both requests wait for it (PostgreSQL serves them in the order they came), or the edit is sent while
// the plan is being calculated.
import type { PlanView } from '@venzini/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { dayLockWaiters, holdDayLock, until } from '../support/day-lock';
import { DAY, usePlanSuite } from '../support/plan-suite';

const { suite, solver, startAgain, post, get, edit, postEdit, saveResources } = usePlanSuite({
  reuse: true,
});

type Answer = Awaited<ReturnType<typeof postEdit>>;
const outcome = (res: Answer) => [
  res.status,
  (res.body as { error?: { code: string } }).error?.code,
];
const REFUSED = [409, 'ERR-API-03'];

let plan: PlanView;
beforeEach(async () => {
  plan = await startAgain();
});

/** A reorder that changes something. */
const reorderOf = (view: PlanView) => {
  const route = view.routes.find((r) => r.stops.length > 1)!;
  const { stop_id } = route.stops[0]!;
  return { kind: 'reorder', stop_id, position: 2, expected_version: view.plan.version } as const;
};
const moveOf = (view: PlanView) => {
  const from = view.routes.find((r) =>
    view.routes.some((t) => t !== r && t.home_warehouse_id === r.home_warehouse_id),
  )!;
  const to = view.routes.find((t) => t !== from && t.home_warehouse_id === from.home_warehouse_id)!;
  return {
    kind: 'move',
    stop_id: from.stops[0]!.stop_id,
    to_route_id: to.route_id,
    position: 1,
    expected_version: view.plan.version,
  } as const;
};

const current = async () => (await get(`?day=${DAY}`)).body as PlanView;
const countOf = async (sql: string) =>
  (await suite.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${sql}`)).rows[0]!.n;

/** Sends the requests one after the other while the day is locked, then lets them go. */
async function inOrder(...requests: (() => Promise<Answer>)[]): Promise<Answer[]> {
  const lock = await holdDayLock(suite.schema.ownerUrl, DAY);
  const answers: Promise<Answer>[] = [];
  try {
    for (const send of requests) {
      answers.push(send());
      await until(
        async () => (await dayLockWaiters(suite.db, DAY, suite.schema.name)) === answers.length,
        `request ${answers.length} to wait for the day lock`,
      );
    }
  } finally {
    await lock.release();
  }
  return Promise.all(answers);
}

describe('the same version sent twice: one 200 and one 409', () => {
  it.each([
    ['a reorder of the optimal plan', false, reorderOf],
    ['a move of the optimal plan', false, moveOf],
    ['a reorder of an edited plan', true, reorderOf],
    ['a move of an edited plan', true, moveOf],
    [
      'a reset',
      true,
      (v: PlanView) => ({ kind: 'reset', expected_version: v.plan.version }) as const,
    ],
  ] as const)('%s, at the same moment', async (_, afterEdit, bodyOf) => {
    const { expected_version: _v, ...first } = moveOf(plan);
    const view = afterEdit ? await edit(plan, first) : plan;
    const edits = await countOf('plan_edit');
    const send = () => postEdit(view.plan.plan_id, bodyOf(view));
    const answers = await inOrder(send, send);
    expect(answers.map(outcome)).toEqual([[200, undefined], REFUSED]);
    expect(await countOf('plan_edit')).toBe(edits + 1);
    expect(await current()).toEqual(answers[0]!.body);
    expect((await current()).plan.version).toBe(view.plan.version + 1);
  });

  it('20 times without any help: always exactly one of the two', async () => {
    let view = plan;
    for (let i = 0; i < 20; i++) {
      const body = reorderOf(view);
      const answers = await Promise.all([
        postEdit(view.plan.plan_id, body),
        postEdit(view.plan.plan_id, body),
      ]);
      expect(answers.map((a) => a.status).sort((a, b) => a - b)).toEqual([200, 409]);
      view = await current();
      expect(view.plan.version).toBe(plan.plan.version + i + 1);
    }
  });
});

describe('an edit and "Make a new plan": the edit is never lost', () => {
  it('the edit is saved during the calculation: the new plan is refused', async () => {
    let edited: Answer | undefined;
    solver.during = async () => {
      edited = await postEdit(plan.plan.plan_id, reorderOf(plan));
    };
    expect(outcome(await post(DAY))).toEqual(REFUSED);
    expect(outcome(edited!)).toEqual([200, undefined]);
    expect(await current()).toEqual(edited!.body);
  });

  it('an edit and its reset during the calculation: the same plan ID, a higher version, refused', async () => {
    let reset: PlanView | undefined;
    solver.during = async () => {
      const { expected_version: _v, ...body } = reorderOf(plan);
      reset = await edit(await edit(plan, body), { kind: 'reset' });
    };
    expect(outcome(await post(DAY))).toEqual(REFUSED);
    expect(reset!.plan.plan_id).toBe(plan.plan.plan_id);
    expect(await current()).toEqual(reset);
  });

  it('both wait to write, the edit first: the new plan is refused', async () => {
    const [edited, generated] = await inOrder(
      () => postEdit(plan.plan.plan_id, reorderOf(plan)),
      () => post(DAY),
    );
    expect([outcome(edited!), outcome(generated!)]).toEqual([[200, undefined], REFUSED]);
    expect(await current()).toEqual(edited!.body);
  });

  it('both wait to write, the new plan first: the edit is refused, not applied to it', async () => {
    const [generated, edited] = await inOrder(
      () => post(DAY),
      () => postEdit(plan.plan.plan_id, reorderOf(plan)),
    );
    expect([outcome(generated!), outcome(edited!)]).toEqual([[201, undefined], REFUSED]);
    expect(await current()).toEqual(generated!.body);
    expect((await current()).plan.kind).toBe('optimal');
  });
});

describe('other writes of the day', () => {
  it('resources saved before the edit: it is calculated on the inputs of the plan', async () => {
    const tanker = plan.routes[0]!.tanker_id;
    await saveResources(DAY, { tankers: [{ tanker_id: tanker, available: false }] });
    const { expected_version: _v, ...body } = reorderOf(plan);
    const edited = await edit(plan, body);
    expect(edited.plan.resources_changed).toBe(true);
    expect(edited.plan.resource_version_id).toBe(plan.plan.resource_version_id);
    expect(edited.routes.map((r) => r.tanker_id)).toContain(tanker);
    await saveResources(DAY, { tankers: [{ tanker_id: tanker, available: true }] });
  });

  it('an edit of one day never waits for another day', async () => {
    const lock = await holdDayLock(suite.schema.ownerUrl, '2026-11-04');
    try {
      expect(outcome(await postEdit(plan.plan.plan_id, reorderOf(plan)))).toEqual([200, undefined]);
    } finally {
      await lock.release();
    }
  });

  it('there is always exactly one current plan for the day', async () => {
    await Promise.all([
      post(DAY),
      postEdit(plan.plan.plan_id, reorderOf(plan)),
      postEdit(plan.plan.plan_id, moveOf(plan)),
    ]);
    expect(await countOf(`plan WHERE is_current AND delivery_day = '${DAY}'`)).toBe(1);
  });
});
