// P7: the re-plan after a rejected delivery (FR-82, D-23, SEQ-05) through API-15 and PostgreSQL. The decision table,
// the log entries and the lock of the resources are in decisions.e2e-spec.ts and decision-log.e2e-spec.ts.
import { PlanView } from '@venzini/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { PlanConstraints } from '../../src/routing/plan-inputs';
import { PlanningInputRepository } from '../../src/routing/planning-input.repository';
import { DAY, usePlanSuite } from '../support/plan-suite';

const {
  suite,
  solver,
  startAgain,
  generate,
  get,
  post,
  edit,
  approve,
  everyRow,
  copyResources,
  saveResources,
  onlyTwoStations,
  withSalesOf,
  decide15,
  decide16,
  postDecision,
} = usePlanSuite({ reuse: true });

const stopsOf = (v: PlanView) => v.routes.flatMap((r) => r.stops);
const stopAt = (v: PlanView, station: string) => stopsOf(v).find((s) => s.station_id === station);
const NOT_DISPATCHED = 'Not dispatched: the manager rejected this delivery.';

let plan: PlanView;
beforeEach(async () => {
  plan = await startAgain();
});

const reject = async (v: PlanView, station: string) => {
  const { answer, view } = await decide15(v, station, 'reject');
  return { view, replan: answer.replan! };
};
const rowOf = async (planId: string) =>
  (await suite.db.query('SELECT * FROM plan WHERE plan_id = $1', [planId])).rows[0];

describe('a rejected delivery (FR-82)', () => {
  it('a new optimal plan without the station, listed with its own sentence', async () => {
    const [first] = stopsOf(plan);
    const { view, replan } = await reject(plan, first!.station_id);
    expect(stopAt(view, first!.station_id)).toBeUndefined();
    expect(view.unserved.filter((u) => u.station_id === first!.station_id)).toEqual(
      first!.quantities.map(({ fuel_type_id }) => ({
        station_id: first!.station_id,
        fuel_type_id,
        risk_level: first!.risk_level,
        hours_to_stockout: first!.hours_to_stockout,
        reason: NOT_DISPATCHED,
      })),
    );
    expect(view.plan).toMatchObject({
      kind: 'optimal',
      parent_plan_id: plan.plan.plan_id,
      version: 1,
      status: 'partly_decided',
    });
    expect(replan).toMatchObject({
      previous_plan_id: plan.plan.plan_id,
      not_dispatched: { station_id: first!.station_id, risk_level: first!.risk_level },
    });
    // The other ranks do not move.
    for (const s of stopsOf(view))
      expect(s.priority_rank).toBe(stopAt(plan, s.station_id)?.priority_rank ?? s.priority_rank);
    expect((await get(`?day=${DAY}`)).body).toEqual(view);

    const old = (await get(`/${plan.plan.plan_id}`)).body as PlanView;
    expect(old.plan.status).toBe('partly_decided');
    expect(stopAt(old, first!.station_id)!.decision_status).toBe('rejected');
    expect((await rowOf(plan.plan.plan_id)).is_current).toBe(false);
  });

  it('the space it frees serves a station that had none (TC-FR-82)', async () => {
    // Without T-01, one tanker is left at Rades and a station finds no room on it.
    const tanker = (available: boolean) =>
      saveResources(DAY, { tankers: [{ tanker_id: 'T-01', available }] });
    await tanker(false);
    try {
      const start = await startAgain();
      const without = start.unserved.map((u) => u.station_id).filter((id) => !stopAt(start, id));
      const { view, replan } = await reject(start, 'ST013');
      expect(replan.newly_served).toHaveLength(1);
      const [served] = replan.newly_served;
      expect(without).toContain(served);
      expect(stopAt(view, served!)!.decision_status).toBe('pending');
      expect(view.unserved.some((u) => u.station_id === served)).toBe(false);
    } finally {
      await tanker(true); // the day is only partly decided: its resources can still change
    }
  });

  it('three in a row, with an edit and a reset between: none ever comes back', async () => {
    const gone: string[] = [];
    let view = plan;
    for (let i = 0; i < 3; i++) {
      const station = stopsOf(view)[i * 2]!.station_id;
      view = (await reject(view, station)).view;
      gone.push(station);
      const route = view.routes.find((r) => r.stops.length > 1)!;
      view = await edit(view, { kind: 'reorder', stop_id: route.stops[0]!.stop_id, position: 2 });
      expect(gone.map((s) => stopAt(view, s))).toEqual(gone.map(() => undefined));
      view = await edit(view, { kind: 'reset' });
      expect(gone.map((s) => stopAt(view, s))).toEqual(gone.map(() => undefined));
      const listed = view.unserved.filter((u) => u.reason === NOT_DISPATCHED);
      expect([...new Set(listed.map((u) => u.station_id))]).toEqual(gone);
    }
    const { constraints } = await rowOf(view.plan.plan_id);
    expect(PlanConstraints.parse(constraints).rejected.map((r) => r.station_id)).toEqual(gone);
    // "Make a new plan" would bring them back, so it is refused (SM-01).
    expect((await post(DAY)).status).toBe(409);
  });

  it('keeps the litres the manager fixed elsewhere, also when a quantity edit follows', async () => {
    const [a, b, c] = stopsOf(plan).map((s) => ({
      station: s.station_id,
      fuel: s.quantities[0]!.fuel_type_id,
    }));
    const set = (v: PlanView, { station, fuel }: typeof a & object, litres: number) =>
      edit(v, {
        kind: 'quantity',
        stop_id: stopAt(v, station)!.stop_id,
        fuel_type_id: fuel,
        litres,
      });
    const litres = (v: PlanView, { station, fuel }: typeof a & object) =>
      stopAt(v, station)!.quantities.find((q) => q.fuel_type_id === fuel)!.final_l;
    const { view } = await reject(await set(plan, a!, 3_333), b!.station);
    expect(litres(view, a!)).toBe(3_333);
    const next = await set(view, c!, 2_222);
    expect([litres(next, a!), litres(next, c!)]).toEqual([3_333, 2_222]);
    expect(stopAt(next, b!.station)).toBeUndefined();
    expect(next.plan.status).toBe('partly_decided');
  });

  it('approvals: kept only where nothing changed, and named by the new stop IDs', async () => {
    const [first, ...others] = stopsOf(plan);
    await approve(
      plan.plan.plan_id,
      others.map((s) => s.station_id),
    );
    const { view, replan } = await reject(plan, first!.station_id);
    const by = (status: string) =>
      stopsOf(view)
        .filter((s) => s.decision_status === status)
        .map((s) => s.stop_id);
    expect(by('approved')).toEqual(replan.kept_approved);
    expect(replan.kept_approved.length).toBeGreaterThan(0);
    expect(by('pending')).toEqual(expect.arrayContaining(replan.returned_to_pending));
    for (const id of replan.kept_approved) {
      const s = stopsOf(view).find((x) => x.stop_id === id)!;
      const old = stopAt(plan, s.station_id)!;
      expect([s.est_arrival, s.quantities]).toEqual([old.est_arrival, old.quantities]);
    }
  });

  it('the last deliveries rejected one by one: no trip left, the day is decided', async () => {
    // A decided plan is read-only (DE-15), so this test has its own day.
    await copyResources('2026-11-07');
    let view = await onlyTwoStations(await generate('2026-11-07'));
    const [a, b] = stopsOf(view).map((s) => s.station_id);
    view = (await reject(view, a!)).view;
    expect([stopsOf(view).map((s) => s.station_id), view.plan.status]).toEqual([
      [b],
      'partly_decided',
    ]);
    view = (await reject(view, b!)).view;
    expect([view.routes, view.plan.status]).toEqual([[], 'decided']);
  });

  it('the last pending one rejected, the other approved: decided, with its approved trip', async () => {
    const day = '2026-11-06';
    await copyResources(day);
    const two = await onlyTwoStations(await generate(day));
    const [a, b] = stopsOf(two).map((s) => s.station_id);
    await approve(two.plan.plan_id, [a!]);
    const { view, replan } = await reject(two, b!);
    expect(stopsOf(view).map((s) => [s.station_id, s.decision_status])).toEqual([[a, 'approved']]);
    expect(replan.returned_to_pending).toEqual([]);
    expect(view.plan.status).toBe('decided');
    expect((await get(`?day=${day}`)).body.plan.status).toBe('decided');
  });
});

describe('the next day (FR-25, FR-38)', () => {
  it('after three rejections, none of them is carried over; one without a tanker is', async () => {
    const [day, next] = ['2026-11-04', '2026-11-05'] as const;
    await copyResources(day);
    await copyResources(next);
    await saveResources(day, {
      drivers: ['D-01', 'D-02'].map((driver_id) => ({ driver_id, available: false })),
    });
    let view = await generate(day);
    const gone: string[] = [];
    for (let i = 0; i < 3; i++) {
      gone.push(stopsOf(view)[0]!.station_id);
      ({ view } = await reject(view, gone[i]!));
    }
    const served = new Set(stopsOf(view).map((s) => s.station_id));
    const byId = (ids: Iterable<string>) => [...new Set(ids)].sort((a, b) => a.localeCompare(b));
    const of = (isRejected: boolean) =>
      byId(
        view.unserved
          .filter((u) => (u.reason === NOT_DISPATCHED) === isRejected && !served.has(u.station_id))
          .map((u) => u.station_id),
      );
    expect(of(true)).toEqual(byId(gone));
    expect(of(false).length).toBeGreaterThan(0);
    // Closed by the manager, as the day would be.
    ({ view } = await decide16(view, 'approve_all'));
    expect(view.plan.status).toBe('decided');
    const inputs = await suite.app
      .get(PlanningInputRepository)
      .read(next, DAY, new Date('2026-11-02T07:00:00.000Z'));
    expect(byId(inputs.carriedOver)).toEqual(of(false));
  });
});

describe('an approved delivery the new plan no longer serves', () => {
  it('is named with its risk, never dropped silently', async () => {
    const [rejected, ...others] = stopsOf(plan);
    let view = plan;
    for (const s of others) ({ view } = await decide15(view, s.station_id, 'approve'));
    // The newest resources leave one driver: most approved deliveries no longer fit.
    const { rows } = await suite.db.query('SELECT driver_id FROM driver ORDER BY driver_id');
    const drivers = (available: boolean) =>
      saveResources(DAY, {
        drivers: rows.slice(1).map(({ driver_id }) => ({ driver_id, available })),
      });
    await drivers(false);
    const { view: after, replan } = await reject(view, rejected!.station_id);
    const lost = others.filter((s) => !stopAt(after, s.station_id));
    expect(lost.length).toBeGreaterThan(0);
    expect(replan.no_longer_served).toEqual(
      lost.map(({ station_id, risk_level }) => ({ station_id, risk_level })),
    );
    // Every approval is in exactly one list.
    const { kept_approved, returned_to_pending, no_longer_served } = replan;
    expect(kept_approved.length + returned_to_pending.length + no_longer_served.length).toBe(
      others.length,
    );
    await drivers(true);
  });
});

describe('a refused or failed rejection leaves every table as it was', () => {
  const refused = async (v: PlanView, stopId: string, status: number, error: object) => {
    const rows = await everyRow();
    const body = { decision: 'reject', expected_version: v.plan.version };
    const res = await postDecision(v.plan.plan_id, stopId, body);
    expect([res.status, res.body.error]).toMatchObject([status, error]);
    expect(await everyRow()).toEqual(rows);
    return res.body.error as object;
  };

  it('another version, an approved delivery, an unknown stop', async () => {
    const [first, second] = stopsOf(plan);
    const old = { ...plan, plan: { ...plan.plan, version: 99 } };
    await refused(old, first!.stop_id, 409, { code: 'ERR-API-03' });
    await approve(plan.plan.plan_id, [second!.station_id]);
    await refused(plan, second!.stop_id, 409, { code: 'ERR-VAL-04' });
    await refused(plan, 'S-none', 404, { code: 'ERR-API-01' });
  });

  it('no plan possible: ERR-PLAN-03 with the text of a rejection', async () => {
    const { rows } = await suite.db.query('SELECT driver_id FROM driver');
    const { rows: before } = await suite.db.query(
      'SELECT driver_id, available FROM driver_availability WHERE resource_version_id = $1',
      [plan.plan.resource_version_id],
    );
    await saveResources(DAY, {
      drivers: rows.map(({ driver_id }) => ({ driver_id, available: false })),
    });
    await refused(plan, stopsOf(plan)[0]!.stop_id, 422, {
      code: 'ERR-PLAN-03',
      message: 'The delivery was not rejected: no plan can be made without it (no drivers).',
    });
    await saveResources(DAY, { drivers: before });
  });

  it('the litres fixed for another station are not possible any more: ERR-PLAN-03 names them', async () => {
    const [fixed, rejected] = stopsOf(plan);
    const { fuel_type_id } = fixed!.quantities[0]!;
    const view = await edit(plan, {
      kind: 'quantity',
      stop_id: fixed!.stop_id,
      fuel_type_id,
      litres: 1_001,
    });
    const { rows: before } = await suite.db.query(
      `SELECT warehouse_id, fuel_type_id, stock_l FROM warehouse_stock
        WHERE resource_version_id = $1 AND fuel_type_id = $2`,
      [plan.plan.resource_version_id, fuel_type_id],
    );
    await saveResources(DAY, { stock: before.map((s) => ({ ...s, stock_l: 900 })) });
    const { rows } = await suite.db.query('SELECT name FROM fuel_type WHERE fuel_type_id = $1', [
      fuel_type_id,
    ]);
    await refused(view, stopAt(view, rejected!.station_id)!.stop_id, 422, {
      code: 'ERR-PLAN-03',
      message:
        'The delivery was not rejected: no plan can be made without it ' +
        `(${fixed!.station_id} ${rows[0].name} 1,001 L: no warehouse has all of it left).`,
    });
    await saveResources(DAY, { stock: before });
    await reject(view, rejected!.station_id);
  });

  it('the day of the plan is not a forecast day any more: ERR-PLAN-03 says so, about no field', async () => {
    const [first] = stopsOf(plan);
    await withSalesOf(DAY, async () => {
      const error = await refused(plan, first!.stop_id, 422, {
        code: 'ERR-PLAN-03',
        message:
          'The delivery was not rejected: no plan can be made without it (this plan is for 03 Nov 2026; ' +
          'a new plan can only be made for 04 Nov 2026 to 10 Nov 2026).',
      });
      expect(error).not.toHaveProperty('field');
    });
    await reject(plan, first!.station_id);
  });

  it('a crash of the engine: ERR-SYS-01, not ERR-SYS-04; the next one works', async () => {
    const [first] = stopsOf(plan);
    solver.during = () => Promise.reject(new Error('engine crashed'));
    await refused(plan, first!.stop_id, 500, { code: 'ERR-SYS-01' });
    expect((await reject(plan, first!.station_id)).view.plan.status).toBe('partly_decided');
  });
});
