// P7 Build 4a: every arrow of SM-01 (the plan) and SM-02 (a delivery) with API-11, API-13, API-15 and API-16, and
// the refused ones (SDD 5.8, Figure 24; docs/phase-7-plan.md, section 4). "only the tanker", "only the litres" and
// "only the arrival, by 1 minute" are in src/routing/plan-write.spec.ts.
import type { PlanView } from '@venzini/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { quantityOf, reorderOf, stopAt, stopsOf } from '../support/plan-bodies';
import { DAY, usePlanSuite } from '../support/plan-suite';

const {
  startAgain,
  get,
  byId,
  post,
  edit,
  postEdit,
  decide15,
  decide16,
  send,
  refused,
  dayLocked,
  putResources,
} = usePlanSuite({ reuse: true, audit: true });

let plan: PlanView;
beforeEach(async () => {
  plan = await startAgain();
});

describe('SM-01: every arrow of the plan', () => {
  const edited = async () => edit(plan, reorderOf(plan));
  const partly = async () =>
    (await decide15(plan, stopsOf(plan).at(-1)!.station_id, 'approve')).view;
  const states = { draft: async () => plan, edited, partly_decided: partly } as const;

  it('nothing → draft → draft: generate, generate again', async () => {
    expect(plan.plan.status).toBe('draft');
    expect((await post(DAY)).body.plan.status).toBe('draft');
  });

  it('draft → edited → draft: a route edit and its reset; a quantity edit from both', async () => {
    const view = await edited();
    expect(view.plan.status).toBe('edited');
    expect((await edit(view, { kind: 'reset' })).plan.status).toBe('draft');
    const now = (await get(`?day=${DAY}`)).body as PlanView;
    const set = await edit(now, quantityOf(now));
    expect(set.plan.status).toBe('draft');
    const again = await edit(set, reorderOf(set));
    expect((await edit(again, quantityOf(again))).plan.status).toBe('draft');
  });

  it.each(['draft', 'edited'] as const)('%s → partly decided: approve, reject', async (from) => {
    const view = await states[from]();
    const [a, b] = stopsOf(view).map((s) => s.station_id);
    const { view: one } = await decide15(view, a!, 'approve');
    expect(one.plan.status).toBe('partly_decided');
    expect((await decide15(one, b!, 'reject')).view.plan.status).toBe('partly_decided');
  });

  it('partly decided stays so: a reorder, a reset, a quantity edit', async () => {
    let view = await partly();
    view = await edit(view, reorderOf(view));
    expect([view.plan.kind, view.plan.status]).toEqual(['edited', 'partly_decided']);
    view = await edit(view, { kind: 'reset' });
    expect([view.plan.kind, view.plan.status]).toEqual(['optimal', 'partly_decided']);
    const { view: rejected } = await decide15(view, stopsOf(view)[0]!.station_id, 'reject');
    expect((await edit(rejected, quantityOf(rejected))).plan.status).toBe('partly_decided');
  });

  it.each(
    (['draft', 'edited', 'partly_decided'] as const).flatMap((from) =>
      (['approve_all', 'reject_all'] as const).map((kind) => [from, kind] as const),
    ),
  )('%s → decided: %s', async (from, kind) => {
    const view = await states[from]();
    expect(view.plan.status).toBe(from);
    const { answer } = await decide16(view, kind);
    expect([answer.plan.status, await dayLocked()]).toEqual(['decided', true]);
  });

  it('refused: a new plan once one delivery is decided', async () => {
    await partly();
    await refused(() => post(DAY), 409, 'ERR-VAL-04');
  });

  it('refused: any write on a decided plan', async () => {
    const { view } = await decide16(await edited(), 'approve_all');
    const { plan_id, version: expected_version } = view.plan;
    for (const body of [reorderOf(view), quantityOf(view), { kind: 'reset' }])
      await refused(() => postEdit(plan_id, { ...body, expected_version }), 409, 'ERR-VAL-04');
    await refused(() => post(DAY), 409, 'ERR-VAL-04');
    const resources = { stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: 1 }] };
    await refused(() => putResources(DAY, resources), 409, 'ERR-VAL-04');
  });
});

describe('SM-02: every arrow of a delivery', () => {
  it('pending → approved → pending when an edit changes it; the others stay approved', async () => {
    const body = reorderOf(plan);
    const route = plan.routes.find((r) => r.stops.some((s) => s.stop_id === body.stop_id))!;
    const other = plan.routes.find((r) => r.tanker_id !== route.tanker_id)!.stops[0]!;
    const { station_id } = route.stops[0]!;
    let { view } = await decide15(plan, station_id, 'approve');
    ({ view } = await decide15(view, other.station_id, 'approve'));
    view = await edit(view, reorderOf(view));
    const status = (v: PlanView) =>
      [station_id, other.station_id].map((s) => stopAt(v, s)!.decision_status);
    expect(status(view)).toEqual(['pending', 'approved']);
    // Approved again: a second entry; the reset takes it back once more.
    ({ view } = await decide15(view, station_id, 'approve'));
    expect(status(view)).toEqual(['approved', 'approved']);
    expect(status(await edit(view, { kind: 'reset' }))).toEqual(['pending', 'approved']);
  });

  it('approved → pending when the manager changes its litres', async () => {
    const { station_id } = stopsOf(plan)[0]!;
    const { view } = await decide15(plan, station_id, 'approve');
    const next = await edit(view, quantityOf(view));
    expect(stopAt(next, station_id)!.decision_status).toBe('pending');
  });

  it('refused: a rejected delivery decided again, on its old plan or on a closed one', async () => {
    const { answer } = await decide15(plan, stopsOf(plan)[0]!.station_id, 'reject');
    const old = await byId(plan.plan.plan_id);
    for (const kind of ['approve', 'reject'] as const)
      await refused(() => send(old, kind, answer.stop.stop_id), 409, 'ERR-API-03');
    const { view } = await decide16(await startAgain(), 'reject_all');
    for (const kind of ['approve', 'reject'] as const)
      await refused(() => send(view, kind), 409, 'ERR-VAL-04');
  });
});
