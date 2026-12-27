// P7 Build 3: the re-plan after a rejected delivery (FR-82, D-23, SEQ-05) at service level, on the seeded PostgreSQL:
// its endpoint, its log entry and the lock of the resources come with Build 4.
import { PlanView } from '@venzini/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import type { SessionUser } from '../../src/core/security/session-user';
import { PlanConstraints } from '../../src/routing/plan-inputs';
import { PlanningInputRepository } from '../../src/routing/planning-input.repository';
import { ReplanService } from '../../src/routing/replan.service';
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
} = usePlanSuite({ reuse: true });

const stopsOf = (v: PlanView) => v.routes.flatMap((r) => r.stops);
const stopAt = (v: PlanView, station: string) => stopsOf(v).find((s) => s.station_id === station);
const NOT_DISPATCHED = 'Not dispatched: the manager rejected this delivery.';

let plan: PlanView;
let sara: SessionUser;
beforeEach(async () => {
  plan = await startAgain();
  const { rows } = await suite.db.query(`SELECT * FROM app_user WHERE login = 'sara.m'`);
  sara = rows[0];
});

const reject = (v: PlanView, station: string, store?: Parameters<ReplanService['reject']>[2]) =>
  suite.app.get(ReplanService).reject(
    {
      planId: v.plan.plan_id,
      stopId: stopAt(v, station)!.stop_id,
      expectedVersion: v.plan.version,
    },
    sara,
    store,
  );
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
    expect((await get(`?day=${DAY}`)).body).toEqual(PlanView.parse(view));

    const old = (await get(`/${plan.plan.plan_id}`)).body as PlanView;
    expect(old.plan.status).toBe('partly_decided');
    expect(stopAt(old, first!.station_id)!.decision_status).toBe('rejected');
    expect((await rowOf(plan.plan.plan_id)).is_current).toBe(false);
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
  it('a rejected station is not carried over; one without a tanker is', async () => {
    const [day, next] = ['2026-11-04', '2026-11-05'] as const;
    await copyResources(day);
    await copyResources(next);
    await saveResources(day, {
      drivers: ['D-01', 'D-02'].map((driver_id) => ({ driver_id, available: false })),
    });
    const made = await generate(day);
    const { view } = await reject(made, stopsOf(made)[0]!.station_id);
    const served = new Set(stopsOf(view).map((s) => s.station_id));
    const of = (isRejected: boolean) => [
      ...new Set(
        view.unserved
          .filter((u) => (u.reason === NOT_DISPATCHED) === isRejected && !served.has(u.station_id))
          .map((u) => u.station_id),
      ),
    ];
    expect(of(true)).toHaveLength(1);
    expect(of(false).length).toBeGreaterThan(0);
    await suite.db.query(`UPDATE plan SET status = 'decided' WHERE plan_id = $1`, [
      view.plan.plan_id,
    ]);
    const inputs = await suite.app
      .get(PlanningInputRepository)
      .read(next, DAY, new Date('2026-11-02T07:00:00.000Z'));
    const byId = (ids: Iterable<string>) => [...ids].sort((a, b) => a.localeCompare(b));
    expect(byId(inputs.carriedOver)).toEqual(byId(of(false)));
  });
});

describe('a refused or failed rejection leaves every table as it was', () => {
  const unchanged = async (work: () => Promise<unknown>, error: object) => {
    const rows = await everyRow();
    await expect(work()).rejects.toMatchObject(error);
    expect(await everyRow()).toEqual(rows);
  };

  it('another version, an approved delivery, an unknown stop', async () => {
    const [first, second] = stopsOf(plan);
    const old = { ...plan, plan: { ...plan.plan, version: 99 } };
    await unchanged(() => reject(old, first!.station_id), { code: 'ERR-API-03' });
    await approve(plan.plan.plan_id, [second!.station_id]);
    await unchanged(() => reject(plan, second!.station_id), { code: 'ERR-VAL-04' });
    const service = suite.app.get(ReplanService);
    const ids = { planId: plan.plan.plan_id, stopId: 'S-none', expectedVersion: 1 };
    await unchanged(() => service.reject(ids, sara), { code: 'ERR-API-01' });
  });

  it('no plan possible: ERR-PLAN-03 with the text of a rejection', async () => {
    const { rows } = await suite.db.query('SELECT driver_id FROM driver');
    const all = (available: boolean) =>
      saveResources(DAY, { drivers: rows.map(({ driver_id }) => ({ driver_id, available })) });
    const { rows: before } = await suite.db.query(
      'SELECT driver_id, available FROM driver_availability WHERE resource_version_id = $1',
      [plan.plan.resource_version_id],
    );
    await all(false);
    await unchanged(() => reject(plan, stopsOf(plan)[0]!.station_id), {
      code: 'ERR-PLAN-03',
      text: 'The delivery was not rejected: no plan can be made without it (no drivers).',
    });
    await saveResources(DAY, { drivers: before });
  });

  it('a crash of the engine, and a failure of the last write; the next one works', async () => {
    const { station_id } = stopsOf(plan)[0]!;
    solver.during = () => Promise.reject(new Error('engine crashed'));
    await unchanged(() => reject(plan, station_id), { message: 'engine crashed' });
    const fail = () => Promise.reject(new Error('the log is full'));
    await unchanged(() => reject(plan, station_id, fail), { message: 'the log is full' });
    expect((await reject(plan, station_id)).view.plan.status).toBe('partly_decided');
  });
});
