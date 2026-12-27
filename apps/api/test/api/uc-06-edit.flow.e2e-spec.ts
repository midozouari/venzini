// P7 flow test of UC-06 "Edit the plan" (Requirement Elicitation 10, UC-06; SRS FR-55 to FR-66, FR-75 to FR-77; SDD SEQ-03, API-12 to API-14), step by
// step through the real API and PostgreSQL. The steps build on each other.
import { formatMessage, Limits, type PlanView } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { DAY, usePlanSuite } from '../support/plan-suite';

const { generate, get, edit, postEdit, refused, send } = usePlanSuite();

type RouteView = PlanView['routes'][number];
const at = (v: PlanView, station: string) => {
  const route = v.routes.find((r) => r.stops.some((s) => s.station_id === station))!;
  return { route, stop: route.stops.find((s) => s.station_id === station)! };
};
const tripIn = (v: PlanView, r: RouteView) =>
  v.routes.find((x) => x.tanker_id === r.tanker_id && x.trip_no === r.trip_no)!;

describe('UC-06 Edit the plan: overload, move back, reorder, reset', () => {
  let optimal: PlanView;
  let view: PlanView;
  let station: string;
  let from: RouteView;
  let to: RouteView;

  it('precondition: a draft plan, that only the manager can edit', async () => {
    optimal = view = await generate();
    const body = { kind: 'reset', expected_version: view.plan.version };
    for (const role of ['dispatcher', 'admin'] as const)
      expect((await postEdit(view.plan.plan_id, body, role)).status).toBe(403);
    // A station whose load does not fit on another tanker of its warehouse.
    const litres = (s: RouteView['stops'][number]) =>
      s.quantities.reduce((sum, q) => sum + q.final_l, 0);
    const found = view.routes
      .flatMap((a) => view.routes.flatMap((b) => a.stops.map((s) => ({ a, b, s }))))
      .find(
        ({ a, b, s }) =>
          a.tanker_id !== b.tanker_id &&
          a.home_warehouse_id === b.home_warehouse_id &&
          b.load.assigned_l + litres(s) > b.load.capacity_l,
      )!;
    station = found.s.station_id;
    from = found.a;
    to = found.b;
  });

  it('the manager moves the station: accepted, with the overload and the difference', async () => {
    view = await edit(view, {
      kind: 'move',
      stop_id: at(view, station).stop.stop_id,
      to_route_id: to.route_id,
      position: 1,
    });
    expect(at(view, station).route.tanker_id).toBe(to.tanker_id);
    expect(tripIn(view, to).stops.map((s) => s.stop_order)).toEqual(
      tripIn(view, to).stops.map((_, i) => i + 1),
    );
    const overload = view.risks.find((r) => r.type === 'RISK-01')!;
    expect(overload).toMatchObject({ severity: 'high', blocks_approval: true });
    expect(overload.reason).toContain(`Tanker ${to.tanker_id} is overloaded`);
    expect(view.approval_blocked).toBe(true);
    expect(view.comparison!.cost_optimal).toBe(optimal.plan.totals.cost_usd);
    expect(view.comparison!.cost_new).toBe(view.plan.totals.cost_usd);
  });

  it('the limit of the overloaded tanker is below what the station gets (FR-75)', async () => {
    const { stop } = at(view, station);
    const { fuel_type_id, final_l } = stop.quantities[0]!;
    const res = await get(`/${view.plan.plan_id}/limits?stop=${stop.stop_id}&fuel=${fuel_type_id}`);
    const limits = Limits.parse(res.body);
    expect(limits.binding_limit).toBe('tanker');
    expect(limits.max_l).toBeLessThan(final_l);
  });

  it('the overloaded tanker blocks its approval and that of the plan (FR-77, BR-21)', async () => {
    const { stop_id } = at(view, station).stop;
    await refused(() => send(view, 'approve', stop_id), 409, 'ERR-PLAN-04');
    await refused(() => send(view, 'approve_all'), 409, 'ERR-PLAN-04');
  });

  it('moved back: the overload is gone and the plan costs what the optimal one does', async () => {
    view = await edit(view, {
      kind: 'move',
      stop_id: at(view, station).stop.stop_id,
      to_route_id: tripIn(view, from).route_id,
      position: at(optimal, station).stop.stop_order,
    });
    expect([view.risks, view.approval_blocked]).toEqual([[], false]);
    expect(view.plan.totals).toEqual(optimal.plan.totals);
    expect(view.comparison).toMatchObject({ cost_diff: 0, km_diff_pct: 0, why: null });
  });

  it('alternative flow: a tanker of another warehouse is refused, nothing changes', async () => {
    const other = view.routes.find((r) => r.home_warehouse_id !== from.home_warehouse_id)!;
    const res = await postEdit(view.plan.plan_id, {
      kind: 'move',
      expected_version: view.plan.version,
      stop_id: at(view, station).stop.stop_id,
      to_route_id: other.route_id,
      position: 1,
    });
    expect([res.status, res.body.error]).toEqual([
      422,
      {
        code: 'WARN-EDIT-01',
        message: formatMessage('WARN-EDIT-01', { warehouse: from.home_warehouse_id }),
      },
    ]);
    expect((await get(`?day=${DAY}`)).body).toEqual(view);
  });

  it('a reorder, then reset: exactly the recommended plan, with a higher version', async () => {
    const route = view.routes.find((r) => r.stops.length > 1)!;
    view = await edit(view, { kind: 'reorder', stop_id: route.stops[0]!.stop_id, position: 2 });
    view = await edit(view, { kind: 'reset' });
    expect(view).toEqual({
      ...optimal,
      plan: { ...optimal.plan, version: optimal.plan.version + 4 },
    });
    expect((await get(`?day=${DAY}`)).body).toEqual(view);
  });
});

describe('UC-06 Edit the plan: quantities', () => {
  let view: PlanView;
  let station: string;
  let fuel: string;
  let max: number;
  const delivered = (v: PlanView) =>
    at(v, station).stop.quantities.find((q) => q.fuel_type_id === fuel)!;
  const quantity = (litres: number) => ({
    kind: 'quantity' as const,
    stop_id: at(view, station).stop.stop_id,
    fuel_type_id: fuel,
    litres,
  });

  it('the manager sees the maximum and why (FR-75)', async () => {
    view = await generate();
    const { station_id, stop_id, quantities } = view.routes[0]!.stops[0]!;
    station = station_id;
    fuel = quantities[0]!.fuel_type_id;
    const res = await get(`/${view.plan.plan_id}/limits?stop=${stop_id}&fuel=${fuel}`);
    const limits = Limits.parse(res.body);
    max = limits.max_l!;
    expect(limits.binding_limit).not.toBeNull();
    expect(max).toBeGreaterThanOrEqual(quantities[0]!.final_l);
  });

  it('1 L above it is refused, and nothing changes (FR-76)', async () => {
    const res = await postEdit(view.plan.plan_id, {
      ...quantity(max + 1),
      expected_version: view.plan.version,
    });
    expect([res.status, res.body.error.field]).toEqual([400, 'litres']);
    expect(res.body.error.code).toMatch(/^ERR-VAL-05[abc]$/);
    expect((await get(`?day=${DAY}`)).body).toEqual(view);
  });

  it('a lower quantity: a new optimal plan with exactly these litres (FR-58, FR-59)', async () => {
    const recommended = delivered(view).recommended_l;
    view = await edit(view, quantity(2_345));
    expect(view.plan.kind).toBe('optimal');
    expect(delivered(view)).toMatchObject({ recommended_l: recommended, final_l: 2_345 });
  });

  it('after a route edit, the next quantity edit asks first (FR-59)', async () => {
    const route = view.routes.find((r) => r.stops.length > 1)!;
    view = await edit(view, { kind: 'reorder', stop_id: route.stops[0]!.stop_id, position: 2 });
    expect(delivered(view).final_l).toBe(2_345);
    const res = await postEdit(view.plan.plan_id, {
      ...quantity(3_456),
      expected_version: view.plan.version,
    });
    expect([res.status, res.body.error.field]).toEqual([400, 'confirm_replace_route_edits']);
    view = await edit(view, { ...quantity(3_456), confirm_replace_route_edits: true });
    expect([view.plan.kind, view.comparison, delivered(view).final_l]).toEqual([
      'optimal',
      null,
      3_456,
    ]);
  });

  it('0 for every fuel: the station leaves the plan, with its reason (FR-38)', async () => {
    const fuels = at(view, station).stop.quantities.map((q) => q.fuel_type_id);
    for (const f of fuels) view = await edit(view, { ...quantity(0), fuel_type_id: f });
    expect(view.unserved.filter((u) => u.station_id === station).map((u) => u.reason)).toEqual(
      fuels.map(() => 'the manager set its quantity to 0'),
    );
    expect(view.routes.flatMap((r) => r.stops).some((s) => s.station_id === station)).toBe(false);
  });
});
