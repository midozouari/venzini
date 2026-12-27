// P7 Build 3, API-13 quantity (UC-06; SRS FR-58, FR-59, FR-71, FR-76, BR-28; D-23; SDD 5.6.4, SEQ-04) through HTTP
// and the seeded PostgreSQL. The PlanValidator checks each new plan before it is stored; here the stored litres are
// compared with what the manager asked. Rejections: plan-rejections.
import { formatMessage, Limits, type PlanView } from '@venzini/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { PlanConstraints } from '../../src/routing/plan-inputs';
import { DAY, usePlanSuite } from '../support/plan-suite';

const logLines: string[] = [];
const {
  suite,
  solver,
  startAgain,
  generate,
  get,
  edit,
  postEdit,
  approve,
  everyRow,
  saveResources,
  onlyTwoStations,
  post,
  withSalesOf,
} = usePlanSuite({ logLines, reuse: true });

type RouteView = PlanView['routes'][number];
const stopsOf = (v: PlanView) => v.routes.flatMap((r) => r.stops);
const stopAt = (v: PlanView, station: string) => stopsOf(v).find((s) => s.station_id === station);
const routeAt = (v: PlanView, station: string): RouteView =>
  v.routes.find((r) => r.stops.some((s) => s.station_id === station))!;
const litresAt = (v: PlanView, station: string, fuel: string) =>
  stopAt(v, station)?.quantities.find((q) => q.fuel_type_id === fuel);
const sum = (litres: readonly number[]) => litres.reduce((a, b) => a + b, 0);

let plan: PlanView;
beforeEach(async () => {
  plan = await startAgain();
});

const limitsOf = async (v: PlanView, station: string, fuel: string) =>
  Limits.parse(
    (await get(`/${v.plan.plan_id}/limits?stop=${stopAt(v, station)!.stop_id}&fuel=${fuel}`)).body,
  );
const quantity = (v: PlanView, station: string, fuel_type_id: string, litres: number) =>
  ({ kind: 'quantity', stop_id: stopAt(v, station)!.stop_id, fuel_type_id, litres }) as const;
const set = (v: PlanView, station: string, fuel: string, litres: number, confirm = false) =>
  edit(v, {
    ...quantity(v, station, fuel, litres),
    ...(confirm && { confirm_replace_route_edits: true }),
  });
const send = (v: PlanView, body: object) =>
  postEdit(v.plan.plan_id, { expected_version: v.plan.version, ...body });

const constraintsOf = async (planId: string) =>
  PlanConstraints.parse(
    (await suite.db.query('SELECT constraints FROM plan WHERE plan_id = $1', [planId])).rows[0]
      .constraints,
  );
/** The stations with two fuels, and one with a single fuel. */
const twoFuels = () => stopsOf(plan).filter((s) => s.quantities.length === 2);
const deliveries = () =>
  stopsOf(plan).flatMap((s) =>
    s.quantities.map((q) => ({ station: s.station_id, fuel: q.fuel_type_id, litres: q.final_l })),
  );
/** A reorder that changes something. */
const reordered = (v: PlanView) => {
  const route = v.routes.find((r) => r.stops.length > 1)!;
  return edit(v, { kind: 'reorder', stop_id: route.stops[0]!.stop_id, position: 2 });
};

describe('a quantity edit makes a new optimal plan (FR-59, SEQ-04)', () => {
  it('any whole litres, exactly; the version goes up, the parent is the plan it replaced', async () => {
    const { station, fuel, litres } = deliveries()[0]!;
    const next = await set(plan, station, fuel, 7_001);
    expect(litresAt(next, station, fuel)).toEqual({
      fuel_type_id: fuel,
      recommended_l: litres,
      final_l: 7_001,
    });
    expect(next.plan).toMatchObject({
      kind: 'optimal',
      parent_plan_id: plan.plan.plan_id,
      version: plan.plan.version + 1,
      status: 'draft',
    });
    expect([next.comparison, next.risks, next.approval_blocked]).toEqual([null, [], false]);
    expect(next.plan.totals.litres).toBe(
      sum(stopsOf(next).flatMap((s) => s.quantities.map((q) => q.final_l))),
    );
    // Litres the manager chose are no shortage.
    expect(
      next.partly_served.some((p) => p.station_id === station && p.fuel_type_id === fuel),
    ).toBe(false);
    expect((await get(`?day=${DAY}`)).body).toEqual(next);
  });

  it('is recorded once in plan_edit, on the new plan, which names it', async () => {
    const { station, fuel } = deliveries()[0]!;
    const next = await set(plan, station, fuel, 5_000);
    const { rows } = await suite.db.query('SELECT * FROM plan_edit WHERE plan_id = $1', [
      next.plan.plan_id,
    ]);
    expect(rows).toHaveLength(1);
    const { fixed, rejected } = await constraintsOf(next.plan.plan_id);
    expect(rejected).toEqual([]);
    expect(fixed).toEqual([
      {
        station_id: station,
        fuel_type_id: fuel,
        litres: 5_000,
        recommended_l: litresAt(plan, station, fuel)!.recommended_l,
        edit_id: rows[0].edit_id,
      },
    ]);
    expect(rows[0]).toMatchObject({ kind: 'quantity', before: { station_id: station } });
    const after = rows[0].after.stops.find((s: { station_id: string }) => s.station_id === station);
    expect(after.quantities).toContainEqual({ fuel_type_id: fuel, litres: 5_000 });
  });

  it('uses the newest resources', async () => {
    const tanker = plan.routes[0]!.tanker_id;
    await saveResources(DAY, { tankers: [{ tanker_id: tanker, available: false }] });
    const elsewhere = deliveries().find((d) => routeAt(plan, d.station).tanker_id !== tanker)!;
    const next = await set(plan, elsewhere.station, elsewhere.fuel, 3_000);
    expect(next.routes.map((r) => r.tanker_id)).not.toContain(tanker);
    expect(next.plan.resources_changed).toBe(false);
    expect(next.plan.resource_version_id).not.toBe(plan.plan.resource_version_id);
    await saveResources(DAY, { tankers: [{ tanker_id: tanker, available: true }] });
  });
});

describe('the maximum is checked again by the server (BR-28, FR-76)', () => {
  /** Makes a limit bind: SQL changes the inputs of the plan, as the engine saw them. */
  const bind = async (which: 'tanker' | 'tank' | 'warehouse') => {
    for (const { station, fuel, litres } of deliveries()) {
      const limits = await limitsOf(plan, station, fuel);
      if (limits.binding_limit === which) return { station, fuel, max: limits.max_l! };
      if (which !== 'warehouse') continue;
      const warehouse = routeAt(plan, station).home_warehouse_id;
      const others = sum(
        plan.routes
          .filter((r) => r.home_warehouse_id === warehouse)
          .flatMap((r) => r.stops)
          .flatMap((s) => s.quantities)
          .filter((q) => q.fuel_type_id === fuel)
          .map((q) => q.final_l),
      );
      // 50 L more than the plan uses, in the resources of the day and so in a new plan.
      await saveResources(DAY, {
        stock: [{ warehouse_id: warehouse, fuel_type_id: fuel, stock_l: others + 50 }],
      });
      plan = await generate();
      const now = await limitsOf(plan, station, fuel);
      expect([now.binding_limit, now.max_l]).toEqual(['warehouse', litres + 50]);
      return { station, fuel, max: now.max_l! };
    }
    throw new Error(`no delivery bound by the ${which}`);
  };

  it.each([
    ['tanker', 'ERR-VAL-05a'],
    ['tank', 'ERR-VAL-05b'],
    ['warehouse', 'ERR-VAL-05c'],
  ] as const)('%s: the maximum is accepted, 1 L more is refused', async (which, code) => {
    const { station, fuel, max } = await bind(which);
    const rows = await everyRow();
    const res = await send(plan, quantity(plan, station, fuel, max + 1));
    expect([res.status, res.body.error.code, res.body.error.field]).toEqual([400, code, 'litres']);
    expect(res.body.error.message).toContain(`Enter ${max.toLocaleString('en-US')} L or less.`);
    expect(await everyRow()).toEqual(rows);

    const next = await set(plan, station, fuel, max);
    expect(litresAt(next, station, fuel)!.final_l).toBe(max);
  });
});

describe('0 litres (FR-58)', () => {
  it('one of two fuels: the stop stays, and the litres can be raised again', async () => {
    const { station_id: station, quantities } = twoFuels()[0]!;
    const [a, b] = quantities;
    const zero = await set(plan, station, a!.fuel_type_id, 0);
    expect(litresAt(zero, station, a!.fuel_type_id)).toMatchObject({
      recommended_l: a!.recommended_l,
      final_l: 0,
    });
    expect(litresAt(zero, station, b!.fuel_type_id)!.final_l).toBeGreaterThan(0);
    expect(zero.unserved.some((u) => u.station_id === station)).toBe(false);

    expect((await limitsOf(zero, station, a!.fuel_type_id)).max_l).toBeGreaterThanOrEqual(1_500);
    const raised = await set(zero, station, a!.fuel_type_id, 1_500);
    expect(litresAt(raised, station, a!.fuel_type_id)).toMatchObject({
      recommended_l: a!.recommended_l,
      final_l: 1_500,
    });
    expect((await constraintsOf(raised.plan.plan_id)).fixed).toHaveLength(1);
  });

  it('both fuels: the stop leaves the plan with its true reason, until a new plan', async () => {
    const { station_id: station, quantities } = twoFuels()[0]!;
    let view = plan;
    for (const q of quantities) view = await set(view, station, q.fuel_type_id, 0);
    expect(stopAt(view, station)).toBeUndefined();
    const unserved = view.unserved.filter((u) => u.station_id === station);
    expect(unserved.map((u) => u.reason)).toEqual(
      quantities.map(() => 'the manager set its quantity to 0'),
    );
    view = await reordered(view);
    expect(view.unserved.filter((u) => u.station_id === station)).toEqual(unserved);
    expect(stopAt(await generate(), station)).toBeDefined();
  });
});

describe('how long the litres stay fixed', () => {
  it('through another quantity edit, a reorder and a reset; a new plan clears them', async () => {
    const [a, b] = [deliveries()[0]!, deliveries().at(-1)!];
    const expectFixed = (v: PlanView) =>
      expect([a, b].map((d) => litresAt(v, d.station, d.fuel)?.final_l)).toEqual([4_321, 2_345]);
    const first = await set(plan, a.station, a.fuel, 4_321);
    const both = await set(first, b.station, b.fuel, 2_345);
    expectFixed(both);
    const edited = await reordered(both);
    expect(edited.plan.kind).toBe('edited');
    expectFixed(edited);
    const reset = await edit(edited, { kind: 'reset' });
    expect(reset.plan.plan_id).toBe(both.plan.plan_id);
    expectFixed(reset);
    for (const v of [edited, reset])
      expect((await constraintsOf(v.plan.plan_id)).fixed).toHaveLength(2);

    // The same fuel again replaces its litres, and its recommended value stays the system's.
    const again = await set(reset, a.station, a.fuel, 1_234);
    expect(litresAt(again, a.station, a.fuel)).toMatchObject({
      recommended_l: a.litres,
      final_l: 1_234,
    });
    expect((await constraintsOf(again.plan.plan_id)).fixed).toHaveLength(2);

    const fresh = await generate();
    expect(await constraintsOf(fresh.plan.plan_id)).toEqual({ fixed: [], rejected: [] });
    expect(deliveriesOf(fresh)).toEqual(deliveriesOf(plan));
  });
  const deliveriesOf = (v: PlanView) =>
    v.routes.map((r) => [r.tanker_id, r.trip_no, r.load.assigned_l]);
});

describe('route edits (FR-59)', () => {
  it('are replaced only when the manager confirmed it', async () => {
    const edited = await reordered(plan);
    const { station, fuel } = deliveries()[0]!;
    const rows = await everyRow();
    for (const over of [{}, { confirm_replace_route_edits: false }]) {
      const res = await send(edited, { ...quantity(edited, station, fuel, 3_000), ...over });
      expect([res.status, res.body.error]).toEqual([
        400,
        {
          code: 'ERR-VAL-01',
          message: 'Confirm replace route edits is required.',
          field: 'confirm_replace_route_edits',
        },
      ]);
    }
    expect(await everyRow()).toEqual(rows);
    const next = await set(edited, station, fuel, 3_000, true);
    expect(next.plan).toMatchObject({
      kind: 'optimal',
      parent_plan_id: edited.plan.plan_id,
      version: edited.plan.version + 1,
    });
    expect([next.comparison, next.risks]).toEqual([null, []]);
  });
});

describe('approvals (D-23) and the end of the day (FR-71)', () => {
  it('stay only where tanker, litres and arrival are the same', async () => {
    const [target, ...others] = stopsOf(plan);
    await approve(
      plan.plan.plan_id,
      stopsOf(plan)
        .map((s) => s.station_id)
        .slice(0, -1),
    );
    const { fuel_type_id } = target!.quantities[0]!;
    const next = await set(plan, target!.station_id, fuel_type_id, 1_000);
    expect(stopAt(next, target!.station_id)!.decision_status).toBe('pending');
    const place = (v: PlanView, station: string) => {
      const { est_arrival, quantities } = stopAt(v, station)!;
      return JSON.stringify([
        routeAt(v, station).tanker_id,
        est_arrival,
        quantities.map((q) => q.final_l),
      ]);
    };
    for (const { station_id } of others.slice(0, -1)) {
      const now = stopAt(next, station_id);
      if (!now) continue;
      const same = place(next, station_id) === place(plan, station_id);
      expect(now.decision_status, station_id).toBe(same ? 'approved' : 'pending');
    }
    expect(next.plan.status).toBe('partly_decided');
  });

  it('0 for the last pending delivery is refused: only a decision closes the day', async () => {
    // Two stations are left to serve; the first one is approved.
    plan = await onlyTwoStations(plan);
    const [first, last] = stopsOf(plan);
    await approve(plan.plan.plan_id, [first!.station_id]);
    const rows = await everyRow();
    const { fuel_type_id } = last!.quantities[0]!;
    const res = await send(plan, quantity(plan, last!.station_id, fuel_type_id, 0));
    expect([res.status, res.body.error]).toEqual([
      400,
      {
        code: 'ERR-VAL-02',
        message: 'Litres: nothing would be left to decide; reject the delivery instead',
        field: 'litres',
      },
    ]);
    expect(await everyRow()).toEqual(rows);
  });
});

describe('refusals and failures leave every table as it was', () => {
  const refused = async (body: object, status: number, code: string, field?: string) => {
    const rows = await everyRow();
    const res = await send(plan, body);
    expect([res.status, res.body.error.code, res.body.error.field]).toEqual([status, code, field]);
    expect(await everyRow()).toEqual(rows);
    return res.body.error.message as string;
  };

  it('an unknown stop, a fuel not delivered there, litres that are no whole number', async () => {
    const { station, fuel } = deliveries()[0]!;
    const good = quantity(plan, station, fuel, 1_000);
    await refused({ ...good, stop_id: 'S-none' }, 404, 'ERR-API-01');
    await refused({ ...good, fuel_type_id: 'none' }, 400, 'ERR-VAL-02', 'fuel_type_id');
    await refused({ ...good, litres: -1 }, 400, 'ERR-VAL-02', 'litres');
    await refused({ ...good, litres: 10.5 }, 400, 'ERR-VAL-02', 'litres');
    await refused({ ...good, expected_version: 99 }, 409, 'ERR-API-03');
  });

  it('the resources changed and the litres are not possible any more: ERR-PLAN-03 names them', async () => {
    const { station, fuel } = deliveries()[0]!;
    const warehouses = [...new Set(plan.routes.map((r) => r.home_warehouse_id))];
    const all = (await suite.db.query('SELECT warehouse_id FROM warehouse ORDER BY 1')).rows;
    const stock = all.map(({ warehouse_id }) => ({
      warehouse_id,
      fuel_type_id: fuel,
      stock_l: 900,
    }));
    expect(warehouses.length).toBeGreaterThan(0);
    const { rows: before } = await suite.db.query(
      `SELECT warehouse_id, fuel_type_id, stock_l FROM warehouse_stock
        WHERE resource_version_id = $1 AND fuel_type_id = $2`,
      [plan.plan.resource_version_id, fuel],
    );
    await saveResources(DAY, { stock });
    const name = (
      await suite.db.query('SELECT name FROM fuel_type WHERE fuel_type_id = $1', [fuel])
    ).rows[0].name;
    expect(await refused(quantity(plan, station, fuel, 1_001), 422, 'ERR-PLAN-03')).toBe(
      `No feasible plan with these quantities: ${station} ${name} 1,001 L: no warehouse has all of it left.`,
    );
    await saveResources(DAY, { stock: before });
    await set(plan, station, fuel, 1_001);
  });

  it('the tank was filled since: ERR-PLAN-03 says how much room it has', async () => {
    const { station, fuel } = deliveries()[0]!;
    const tank = [station, fuel];
    const where = 'WHERE station_id = $1 AND fuel_type_id = $2';
    const { rows } = await suite.db.query(
      `SELECT capacity_l, current_level_l FROM tank ${where}`,
      tank,
    );
    const level = (l: number) =>
      suite.db.query(`UPDATE tank SET current_level_l = $3 ${where}`, [...tank, l]);
    await level(rows[0].capacity_l - 500);
    expect(await refused(quantity(plan, station, fuel, 501), 422, 'ERR-PLAN-03')).toContain(
      'L: the tank has only 500 L of free space',
    );
    // What still fits is delivered exactly, although the station does not need fuel any more.
    const next = await set(plan, station, fuel, 500);
    expect(litresAt(next, station, fuel)!.final_l).toBe(500);
    await level(rows[0].current_level_l);
  });

  it('the day of the plan is not a forecast day any more: ERR-PLAN-03 says so, about no field', async () => {
    const { station, fuel } = deliveries()[0]!;
    await withSalesOf(DAY, async () => {
      expect(await refused(quantity(plan, station, fuel, 1_001), 422, 'ERR-PLAN-03')).toBe(
        'No feasible plan with these quantities: this plan is for 03 Nov 2026; ' +
          'a new plan can only be made for 04 Nov 2026 to 10 Nov 2026.',
      );
      // API-11 names the field: there the manager chose the day.
      const res = await post(DAY);
      expect([res.status, res.body.error]).toMatchObject([
        400,
        { code: 'ERR-VAL-02', field: 'delivery_day' },
      ]);
    });
    await set(plan, station, fuel, 1_001);
  });

  it('a plan that breaks a rule is withheld (500 ERR-SYS-02): a litre lost is caught', async () => {
    const { station, fuel } = deliveries()[0]!;
    solver.change = (result) => ({
      ...result,
      routes: result.routes.map((r) => ({
        ...r,
        stops: r.stops.map((s) => ({
          ...s,
          quantities: s.quantities.map((q) =>
            s.stationId === station && q.fuelTypeId === fuel ? { ...q, litres: q.litres - 1 } : q,
          ),
        })),
      })),
    });
    await refused(quantity(plan, station, fuel, 3_000), 500, 'ERR-SYS-02');
    await set(plan, station, fuel, 3_000);
  });

  it.each([
    ['the calculation', null],
    ['the last write', 'plan_edit'],
    ['the stops', 'stop_quantity'],
  ])(
    'a failure in %s: 500 ERR-SYS-01 with the text of an edit, and the next one works',
    async (_, table) => {
      const { station, fuel } = deliveries()[0]!;
      const body = quantity(plan, station, fuel, 2_000);
      const name = 'test_refuses_all';
      if (table)
        await suite.db.query(
          `ALTER TABLE ${table} ADD CONSTRAINT ${name} CHECK (${table === 'plan_edit' ? "kind <> 'quantity'" : 'final_l < 0'}) NOT VALID`,
        );
      else solver.during = () => Promise.reject(new Error('engine crashed'));
      try {
        expect(await refused(body, 500, 'ERR-SYS-01')).toBe(formatMessage('ERR-SYS-01'));
      } finally {
        if (table) await suite.db.query(`ALTER TABLE ${table} DROP CONSTRAINT ${name}`);
      }
      await set(plan, station, fuel, 2_000);
    },
  );
});
