// P7 Build 2, API-13 (reorder, move, reset) and API-14 (UC-06; SRS FR-55 to FR-57, FR-60 to FR-66, FR-71, FR-75;
// D-02, D-23; SDD 5.6.4, SEQ-03) through HTTP and the seeded PostgreSQL. What is shown is compared with the
// engines, called here on the problem of the plan. Races: plan-edits-races.
import { formatMessage, Limits, type PlanView } from '@venzini/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { Alg05CostCalculator, changePct } from '../../src/cost/engine/cost-calculator';
import { analyseEdit, type EditRisk } from '../../src/edit/engine/edit-analyzer';
import { quantityLimit } from '../../src/edit/engine/quantity-limit';
import { editRiskReason, whyNotOptimal } from '../../src/explanation/edit-reasons';
import { moveStop, type StopMove } from '../../src/routing/engine/recalculate';
import type { RoutingProblem, RoutingResult } from '../../src/routing/engine/routing-types';
import { readable } from '../ai/plan-rows-kit';
import { engineFields, routeFields, tunisMin } from '../support/plan-fields';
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
  decide,
  copyResources,
} = usePlanSuite({ logLines, reuse: true });
const cost = new Alg05CostCalculator();

type RouteView = PlanView['routes'][number];
const stopsOf = (v: PlanView) => v.routes.flatMap((r) => r.stops);
const stopAt = (v: PlanView, station: string) => stopsOf(v).find((s) => s.station_id === station)!;
const routeAt = (v: PlanView, station: string) =>
  v.routes.find((r) => r.stops.some((s) => s.station_id === station))!;
const tripOf = (r: RouteView) => ({ tankerId: r.tanker_id, tripNo: r.trip_no as 1 | 2 });
const isTrip = (a: RouteView, b: RouteView) =>
  a.tanker_id === b.tanker_id && a.trip_no === b.trip_no;
const ofType = (type: string) => (r: { type: string }) => r.type === type;

let problem: RoutingProblem;
let optimal: RoutingResult;
let plan: PlanView;

beforeEach(async () => {
  plan = await startAgain();
  problem = solver.problem;
  optimal = readable(solver.result);
});

const calculated = (from: RoutingResult, move: StopMove): RoutingResult => {
  const outcome = moveStop(problem, cost, from, move);
  if (outcome.kind !== 'plan') throw new Error('expected a plan');
  return outcome.result;
};

/** Every move to another tanker of the same warehouse, and every reorder. */
const candidates = () =>
  plan.routes.flatMap((from) =>
    from.stops.flatMap((stop) =>
      plan.routes
        .filter((to) => to.home_warehouse_id === from.home_warehouse_id)
        .flatMap((to) =>
          Array.from({ length: to.stops.length + (to === from ? 0 : 1) }, (_, i) => ({
            stop,
            from,
            to,
            position: i + 1,
          })),
        )
        .filter((c) => c.to !== from || c.position !== stop.stop_order),
    ),
  );
type Candidate = ReturnType<typeof candidates>[number];

const engineMove = ({ stop, to, position }: Candidate): StopMove => ({
  stationId: stop.station_id,
  to: tripOf(to),
  position,
});
const bodyOf = ({ stop, from, to, position }: Candidate) =>
  to === from
    ? ({ kind: 'reorder', stop_id: stop.stop_id, position } as const)
    : ({ kind: 'move', stop_id: stop.stop_id, to_route_id: to.route_id, position } as const);

/** The first possible move whose risks match. */
function findMove(wanted: (risks: EditRisk[], c: Candidate) => boolean): Candidate {
  const found = candidates().find((c) => {
    const outcome = moveStop(problem, cost, optimal, engineMove(c));
    return outcome.kind === 'plan' && wanted(analyseEdit(problem, optimal, outcome.result), c);
  });
  if (!found) throw new Error('no such move in the seeded plan');
  return found;
}

/** Puts a station back where the optimal plan has it. */
const backOf = (view: PlanView, station: string) => {
  const home = routeAt(plan, station);
  const target = view.routes.find((r) => isTrip(r, home))!;
  const position = stopAt(plan, station).stop_order;
  const { stop_id } = stopAt(view, station);
  return target === routeAt(view, station)
    ? ({ kind: 'reorder', stop_id, position } as const)
    : ({ kind: 'move', stop_id, to_route_id: target.route_id, position } as const);
};

const rowsOf = async (planId: string) => {
  const of = async (sql: string) => (await suite.db.query(sql, [planId])).rows;
  return {
    plan: await of(
      `SELECT to_jsonb(p) - '{is_current,updated_at}'::text[] AS row FROM plan p WHERE plan_id = $1`,
    ),
    route: await of('SELECT to_jsonb(r) AS row FROM route r WHERE plan_id = $1 ORDER BY route_id'),
    stop: await of('SELECT to_jsonb(s) AS row FROM stop s WHERE plan_id = $1 ORDER BY stop_id'),
    quantities: await of(
      `SELECT to_jsonb(q) AS row FROM stop_quantity q JOIN stop USING (stop_id)
        WHERE plan_id = $1 ORDER BY stop_id, fuel_type_id`,
    ),
    risk: await of('SELECT to_jsonb(k) AS row FROM risk k WHERE plan_id = $1'),
  };
};

/** Every field of the view against the engines. */
function expectCalculated(view: PlanView, edited: RoutingResult): void {
  expect(routeFields(view)).toEqual(engineFields(edited));
  expect(view.plan.totals).toEqual({
    km: edited.totals.kmHundredths / 100,
    minutes: edited.totals.minutes,
    litres: edited.totals.litres,
    cost_usd: edited.cost!.shownUsd,
  });
  const km = edited.totals.kmHundredths - optimal.totals.kmHundredths;
  const cents = edited.cost!.cents - optimal.cost!.cents;
  expect(view.comparison).toEqual({
    cost_optimal: optimal.cost!.shownUsd,
    cost_new: edited.cost!.shownUsd,
    cost_diff: cents / 100,
    cost_diff_pct: changePct(optimal.cost!.cents, edited.cost!.cents),
    km_diff_pct: changePct(optimal.totals.kmHundredths, edited.totals.kmHundredths),
    minutes_diff_pct: changePct(optimal.totals.minutes, edited.totals.minutes),
    why: whyNotOptimal(cents, km),
  });
  const risks = analyseEdit(problem, optimal, edited);
  const routeId = (t: { tankerId: string; tripNo: number }) =>
    view.routes.find((r) => r.tanker_id === t.tankerId && r.trip_no === t.tripNo)!.route_id;
  const names = new Map(fuelNames);
  expect(view.risks.map(({ risk_id: _id, ...r }) => r)).toEqual(
    risks.map((r) => ({
      type: r.type,
      severity: r.severity,
      blocks_approval: r.type === 'RISK-01',
      affected: {
        routes: r.affected.trips.map(routeId),
        stops: r.affected.stations.map((s) => stopAt(view, s).stop_id),
        segments: r.affected.segments.map((s) => `${routeId(s)}#${s.index}`),
      },
      reason: editRiskReason(r, (id) => names.get(id)!),
    })),
  );
  expect(view.approval_blocked).toBe(risks.some(ofType('RISK-01')));
}

let fuelNames: [string, string][];
beforeEach(async () => {
  const { rows } = await suite.db.query<{ fuel_type_id: string; name: string }>(
    'SELECT fuel_type_id, name FROM fuel_type',
  );
  fuelNames = rows.map((r) => [r.fuel_type_id, r.name]);
});

describe('the first edit copies the optimal plan (SEQ-03)', () => {
  it('leaves it unchanged row by row, and gives the copy new IDs', async () => {
    const before = await rowsOf(plan.plan.plan_id);
    const c = findMove(() => true);
    const edited = await edit(plan, bodyOf(c));
    expect(await rowsOf(plan.plan.plan_id)).toEqual(before);
    expect(edited.plan).toMatchObject({
      kind: 'edited',
      status: 'edited',
      parent_plan_id: plan.plan.plan_id,
      version: plan.plan.version + 1,
      resource_version_id: plan.plan.resource_version_id,
    });
    const ids = (v: PlanView) => [
      v.plan.plan_id,
      ...v.routes.map((r) => r.route_id),
      ...stopsOf(v).map((s) => s.stop_id),
    ];
    expect(ids(edited).filter((id) => ids(plan).includes(id))).toEqual([]);
    // The copy is the current plan of the day; the optimal one can still be read.
    expect((await get(`?day=${DAY}`)).body).toEqual(edited);
    expect((await get(`/${plan.plan.plan_id}`)).body).toEqual(plan);
    // It can be edited, reset and checked like its parent: same inputs and versions.
    const { rows } = await suite.db.query(
      `SELECT count(*)::int AS n FROM plan a JOIN plan b ON b.plan_id = a.parent_plan_id
        WHERE a.plan_id = $1 AND a.inputs = b.inputs AND a.constraints = b.constraints
          AND a.data_version = b.data_version AND a.model_versions = b.model_versions
          AND a.notes = b.notes AND a.unserved = b.unserved`,
      [edited.plan.plan_id],
    );
    expect(rows).toEqual([{ n: 1 }]);
  });

  it('the next edits keep the plan and its IDs; the other trips are not written', async () => {
    const first = await edit(plan, bodyOf(findMove(() => true)));
    const c = findMove((_, x) => x.to !== x.from);
    const target = first.routes.find((r) => isTrip(r, c.to))!;
    const { stop_id } = stopAt(first, c.stop.station_id);
    const untouched = `SELECT count(*)::int AS n FROM route
      WHERE plan_id = $1 AND updated_at = created_at AND tanker_id <> ALL($2)`;
    const second = await edit(first, {
      kind: 'move',
      stop_id,
      to_route_id: target.route_id,
      position: 1,
    });
    expect([second.plan.plan_id, second.plan.version]).toEqual([
      first.plan.plan_id,
      first.plan.version + 1,
    ]);
    const ids = (v: PlanView) =>
      stopsOf(v)
        .map((s) => s.stop_id)
        .sort((a, b) => a.localeCompare(b));
    expect(ids(second)).toEqual(ids(first));
    const { rows } = await suite.db.query(untouched, [
      first.plan.plan_id,
      [c.from.tanker_id, c.to.tanker_id],
    ]);
    const others = first.routes.filter(
      (r) => r.tanker_id !== c.from.tanker_id && r.tanker_id !== c.to.tanker_id,
    );
    expect(rows).toEqual([{ n: others.length }]);
  });
});

describe('what is shown is what the engines calculated, field by field', () => {
  it('for a chain of 12 edits: totals, routes, comparison, why, risks and their reasons', async () => {
    const all = candidates();
    let view = plan;
    let now = optimal;
    let made = 0;
    const seen = new Set<string>();
    // Spread over the whole list, so that every tanker and both kinds take part.
    for (let i = 0; made < 12; i += Math.max(1, Math.floor(all.length / 13))) {
      const c = all[i % all.length]!;
      const target = view.routes.find((r) => isTrip(r, c.to))!;
      const from = routeAt(view, c.stop.station_id);
      const { stop_id, stop_order } = stopAt(view, c.stop.station_id);
      const last = target.stops.length + (target === from ? 0 : 1);
      const position = Math.min(c.position, last);
      if (target === from && position === stop_order) continue;
      const outcome = moveStop(problem, cost, now, {
        stationId: c.stop.station_id,
        to: tripOf(target),
        position,
      });
      if (outcome.kind !== 'plan') continue;
      now = outcome.result;
      view = await edit(
        view,
        target === from
          ? { kind: 'reorder', stop_id, position }
          : { kind: 'move', stop_id, to_route_id: target.route_id, position },
      );
      expectCalculated(view, now);
      expect((await get(`/${view.plan.plan_id}`)).body).toEqual(view);
      for (const r of view.risks) seen.add(r.type);
      made++;
    }
    expect(seen.size).toBeGreaterThan(3);
  });

  it('a plan edited by hand back to the optimal one shows no difference and no risk', async () => {
    const c = findMove((risks) => risks.length > 0);
    const edited = await edit(plan, bodyOf(c));
    const back = await edit(edited, backOf(edited, c.stop.station_id));
    expectCalculated(back, optimal);
    expect([back.plan.kind, back.risks, back.comparison!.cost_diff]).toEqual(['edited', [], 0]);
  });

  it('stores the measured value of each risk (TBL-22)', async () => {
    const c = findMove((risks) => risks.some(ofType('RISK-04')) && risks.some(ofType('RISK-05')));
    const { plan: made } = await edit(plan, bodyOf(c));
    const risks = analyseEdit(problem, optimal, calculated(optimal, engineMove(c)));
    const { rows } = await suite.db.query<{ type: string; measured_value: string | null }>(
      'SELECT type, measured_value FROM risk WHERE plan_id = $1 ORDER BY length(risk_id), risk_id',
      [made.plan_id],
    );
    const measured = (r: EditRisk) => ('lateMin' in r ? r.lateMin : 'pct' in r ? r.pct : null);
    expect(
      rows.map((r) => [r.type, r.measured_value === null ? null : Number(r.measured_value)]),
    ).toEqual(risks.map((r) => [r.type, measured(r)]));
  });
});

describe('overload (D-02, FR-56, BR-21, BR-31)', () => {
  /** Gives a tanker of the plan's inputs one compartment per fuel, exactly full after the move, plus `freeL`. */
  async function fitExactly(c: Candidate, freeL: number): Promise<void> {
    const load = new Map<string, number>();
    for (const q of [...c.to.stops, c.stop].flatMap((s) => s.quantities))
      load.set(q.fuel_type_id, (load.get(q.fuel_type_id) ?? 0) + q.final_l);
    const added = c.stop.quantities[0]!.fuel_type_id;
    const compartments = [...load].map(([fuel, litres], i) => ({
      position: i + 1,
      sizeL: litres + (fuel === added ? freeL : 0),
    }));
    const inputs = {
      ...problem,
      tankers: problem.tankers.map((t) =>
        t.tankerId === c.to.tanker_id ? { ...t, compartments } : t,
      ),
    };
    await suite.db.query('UPDATE plan SET inputs = $2 WHERE plan_id = $1', [
      plan.plan.plan_id,
      JSON.stringify(inputs),
    ]);
  }
  const toSingleTrip = () =>
    findMove(
      (_, c) =>
        c.to !== c.from && plan.routes.filter((r) => r.tanker_id === c.to.tanker_id).length === 1,
    );

  it('by 0 L: accepted without RISK-01', async () => {
    const c = toSingleTrip();
    await fitExactly(c, 0);
    const edited = await edit(plan, bodyOf(c));
    expect(edited.risks.filter(ofType('RISK-01'))).toEqual([]);
    expect(edited.approval_blocked).toBe(false);
  });

  it('by 1 L: accepted, RISK-01 high, approval blocked; moving the station back removes it', async () => {
    const c = toSingleTrip();
    await fitExactly(c, -1);
    const edited = await edit(plan, bodyOf(c));
    const target = edited.routes.find((r) => isTrip(r, c.to))!;
    expect(edited.approval_blocked).toBe(true);
    const overloads = edited.risks.filter(ofType('RISK-01'));
    expect(overloads).toHaveLength(1);
    expect(overloads[0]).toMatchObject({
      severity: 'high',
      blocks_approval: true,
      affected: { routes: [target.route_id], stops: target.stops.map((s) => s.stop_id) },
    });
    expect(overloads[0]!.reason).toMatch(/\b1 L\b/);
    const back = await edit(edited, backOf(edited, c.stop.station_id));
    expect([back.approval_blocked, back.risks]).toEqual([false, []]);
    const { rows } = await suite.db.query('SELECT 1 FROM risk WHERE plan_id = $1', [
      back.plan.plan_id,
    ]);
    expect(rows).toEqual([]);
  });
});

describe('approvals (D-23, FR-71, SM-02)', () => {
  const AT = '2026-11-02T06:30:00.000Z';
  const decisions = async (planId: string) => {
    const { rows } = await suite.db.query<{
      station_id: string;
      decision_status: string;
      decided_at: Date | null;
    }>('SELECT station_id, decision_status, decided_at FROM stop WHERE plan_id = $1', [planId]);
    return new Map(
      rows.map((r) => [r.station_id, [r.decision_status, r.decided_at?.toISOString() ?? null]]),
    );
  };
  /** Stations whose tanker or arrival differs between two views. */
  const changed = (a: PlanView, b: PlanView) =>
    stopsOf(a)
      .map((s) => s.station_id)
      .filter(
        (id) =>
          routeAt(a, id).tanker_id !== routeAt(b, id).tanker_id ||
          stopAt(a, id).est_arrival !== stopAt(b, id).est_arrival,
      );

  it('kept where neither the tanker nor the arrival changes, pending again elsewhere', async () => {
    const c = findMove(
      (_, x) => x.to !== x.from && x.to.stops.length > 0 && x.from.stops.length > 1,
    );
    const pending = stopsOf(plan).find((s) => s.station_id !== c.stop.station_id)!.station_id;
    const approved = stopsOf(plan)
      .map((s) => s.station_id)
      .filter((id) => id !== pending);
    await approve(plan.plan.plan_id, approved);
    const edited = await edit(plan, bodyOf(c));
    const moved = changed(plan, edited);
    const now = await decisions(edited.plan.plan_id);
    expect(moved).toContain(c.stop.station_id);
    // A stop that stays on its tanker and only arrives at another time is among them.
    expect(moved.some((id) => routeAt(plan, id).tanker_id === routeAt(edited, id).tanker_id)).toBe(
      true,
    );
    for (const id of stopsOf(plan).map((s) => s.station_id)) {
      const kept = approved.includes(id) && !moved.includes(id);
      expect(now.get(id), id).toEqual(kept ? ['approved', AT] : ['pending', null]);
    }
    expect(edited.plan.status).toBe('partly_decided');
  });

  it('pending again when only its tanker changes', async () => {
    const c = findMove((_, x) => x.to !== x.from && x.to.tanker_id !== x.from.tanker_id);
    const { arrivalMin } = calculated(optimal, engineMove(c))
      .routes.flatMap((r) => r.stops)
      .find((s) => s.stationId === c.stop.station_id)!;
    // The approved stop already arrives at the minute it will have on the other tanker.
    await suite.db.query('UPDATE stop SET est_arrival = $2 WHERE stop_id = $1', [
      c.stop.stop_id,
      new Date(Date.parse(`${DAY}T00:00:00+01:00`) + arrivalMin * 60_000),
    ]);
    await approve(plan.plan.plan_id, [c.stop.station_id]);
    const edited = await edit(plan, bodyOf(c));
    expect(tunisMin(stopAt(edited, c.stop.station_id).est_arrival)).toBe(arrivalMin);
    expect((await decisions(edited.plan.plan_id)).get(c.stop.station_id)).toEqual([
      'pending',
      null,
    ]);
    // It was the only approval: nothing is decided any more.
    expect(edited.plan.status).toBe('edited');
  });

  it('given on the edited plan, they survive a reset where nothing changed for them', async () => {
    const c = findMove((_, x) => x.to !== x.from);
    const edited = await edit(plan, bodyOf(c));
    const moved = changed(plan, edited);
    const same = stopsOf(plan)
      .map((s) => s.station_id)
      .find((id) => !moved.includes(id))!;
    await approve(edited.plan.plan_id, [same, c.stop.station_id]);
    const reset = await edit(edited, { kind: 'reset' });
    const now = await decisions(reset.plan.plan_id);
    expect(now.get(same)).toEqual(['approved', AT]);
    expect(now.get(c.stop.station_id)).toEqual(['pending', null]);
    expect(reset.plan.status).toBe('partly_decided');
  });

  it('never come back from the older plan at a reset', async () => {
    const c = findMove((_, x) => x.to !== x.from);
    await approve(plan.plan.plan_id, [c.stop.station_id]);
    const edited = await edit(plan, bodyOf(c));
    expect((await decisions(plan.plan.plan_id)).get(c.stop.station_id)).toEqual(['approved', AT]);
    const reset = await edit(edited, { kind: 'reset' });
    expect(reset.plan.plan_id).toBe(plan.plan.plan_id);
    expect(stopsOf(reset).filter((s) => s.decision_status !== 'pending')).toEqual([]);
    expect(reset.plan.status).toBe('draft');
  });
});

describe('reset (FR-60)', () => {
  it('brings back exactly the optimal plan, row by row, with a higher version', async () => {
    const before = await rowsOf(plan.plan.plan_id);
    let edited = await edit(plan, bodyOf(findMove((risks) => risks.length > 0)));
    const c = findMove((_, x) => x.to !== x.from);
    edited = await edit(edited, {
      kind: 'move',
      stop_id: stopAt(edited, c.stop.station_id).stop_id,
      to_route_id: edited.routes.find((r) => isTrip(r, c.to))!.route_id,
      position: 1,
    });
    const reset = await edit(edited, { kind: 'reset' });
    const version = plan.plan.version + 3;
    expect(reset).toEqual({ ...plan, plan: { ...plan.plan, version } });
    const after = await rowsOf(plan.plan.plan_id);
    const [row] = before.plan as { row: object }[];
    expect(after).toEqual({ ...before, plan: [{ row: { ...row!.row, version } }] });
    expect((await get(`?day=${DAY}`)).body).toEqual(reset);
    // The version the manager had before the edits is refused.
    const stale = await postEdit(plan.plan.plan_id, {
      ...bodyOf(c),
      expected_version: plan.plan.version,
    });
    expect([stale.status, stale.body.error.code]).toEqual([409, 'ERR-API-03']);
    // And the plan can be edited again, from a new copy.
    const again = await edit(reset, bodyOf(c));
    expect(again.plan).toMatchObject({ version: version + 1, parent_plan_id: plan.plan.plan_id });
    expect(again.plan.plan_id).not.toBe(edited.plan.plan_id);
  });

  it('of a plan without route edits changes nothing', async () => {
    const rows = await everyRow();
    expect(await edit(plan, { kind: 'reset' })).toEqual(plan);
    expect(await everyRow()).toEqual(rows);
  });
});

describe('the history of the edits (TBL-23)', () => {
  it('keeps each edit on the edited plan, the reset last, with the changed stops only', async () => {
    const c = findMove((_, x) => x.to !== x.from);
    const edited = await edit(plan, bodyOf(c));
    await edit(edited, { kind: 'reset' });
    const { rows } = await suite.db.query<{
      kind: string;
      login: string;
      before: { station_id: string | null; stops: { station_id: string; tanker_id: string }[] };
      after: { station_id: string | null; stops: { station_id: string; tanker_id: string }[] };
    }>(
      `SELECT kind, login, before, after FROM plan_edit JOIN app_user u ON u.id = user_id
        WHERE plan_id = $1 ORDER BY length(edit_id), edit_id`,
      [edited.plan.plan_id],
    );
    expect(rows.map((r) => [r.kind, r.login, r.after.station_id])).toEqual([
      ['move', 'sara.m', c.stop.station_id],
      ['reset', 'sara.m', null],
    ]);
    const tankerIn = (side: (typeof rows)[number]['before']) =>
      side.stops.find((s) => s.station_id === c.stop.station_id)?.tanker_id;
    expect([tankerIn(rows[0]!.before), tankerIn(rows[0]!.after)]).toEqual([
      c.from.tanker_id,
      c.to.tanker_id,
    ]);
    expect(rows[1]!.before.stops).toEqual(rows[0]!.after.stops);
    expect(rows[0]!.before.stops.length).toBeLessThan(stopsOf(plan).length);
  });
});

describe('a stop dropped where it was (FR-55)', () => {
  const dropInPlace = async (view: PlanView) => {
    const rows = await everyRow();
    const { stop_id, stop_order } = stopsOf(view)[0]!;
    expect(await edit(view, { kind: 'reorder', stop_id, position: stop_order })).toEqual(view);
    expect(await everyRow()).toEqual(rows);
  };

  it('writes nothing, on an optimal and on an edited plan', async () => {
    await dropInPlace(plan);
    await dropInPlace(await edit(plan, bodyOf(findMove(() => true))));
  });
});

describe('any failure leaves every table unchanged (FR-57, NFR-26)', () => {
  const undone = { code: 'ERR-SYS-01', message: formatMessage('ERR-SYS-01') };

  /** While `work` runs, the database refuses every row written to the table. */
  async function refusing(table: string, work: () => Promise<void>): Promise<void> {
    await suite.db.query(`ALTER TABLE ${table} ADD CONSTRAINT test_no CHECK (false) NOT VALID`);
    try {
      await work();
    } finally {
      await suite.db.query(`ALTER TABLE ${table} DROP CONSTRAINT test_no`);
    }
  }

  it.each([
    ['the first edit', ['plan', 'route', 'stop', 'stop_quantity', 'risk', 'plan_edit']],
    ['a later edit', ['plan', 'route', 'stop', 'risk', 'plan_edit']],
    ['a reset', ['plan', 'stop', 'plan_edit']],
  ] as const)('%s: 500 ERR-SYS-01, edit undone', async (which, tables) => {
    const c = findMove((risks, x) => risks.length > 0 && x.to !== x.from);
    let view = plan;
    let body: object = bodyOf(c);
    if (which !== 'the first edit') {
      view = await edit(plan, bodyOf(c));
      // An approval of the edited plan that the reset has to write.
      const same = stopsOf(plan).find(
        (s) => stopAt(view, s.station_id).est_arrival === s.est_arrival,
      )!;
      await approve(view.plan.plan_id, [same.station_id]);
      body = which === 'a reset' ? { kind: 'reset' } : backOf(view, c.stop.station_id);
      if (which === 'a later edit') {
        // Another tanker's plan stays worse, so the later edit writes risks too.
        const first = view.routes.find((r) => isTrip(r, c.to))!;
        const { stop_id, stop_order } = stopAt(view, c.stop.station_id);
        const position = stop_order === 1 ? first.stops.length : 1;
        body = { kind: 'reorder', stop_id, position };
      }
    }
    const rows = await everyRow();
    const from = logLines.length;
    for (const table of tables)
      await refusing(table, async () => {
        const res = await postEdit(view.plan.plan_id, {
          ...body,
          expected_version: view.plan.version,
        });
        expect([res.status, res.body], table).toEqual([500, { error: undone }]);
      });
    expect(await everyRow()).toEqual(rows);
    // The cause is in the log, never in the answer.
    const errors = logLines
      .slice(from)
      .map((l) => JSON.parse(l) as { code?: string; err?: { message: string } })
      .filter((l) => l.code === 'ERR-SYS-01');
    expect(errors).toHaveLength(tables.length);
    for (const e of errors) expect(e.err?.message).toBeTruthy();
    // The same edit then works.
    await edit(view, body as { kind: 'reset' });
  });

  it('a result the PlanValidator refuses is undone too, and logged', async () => {
    const c = findMove((_, x) => x.to !== x.from);
    const other = plan.routes.find(
      (r) => r.tanker_id !== c.to.tanker_id && r.tanker_id !== c.from.tanker_id,
    )!;
    await suite.db.query('UPDATE route SET litres = litres + 1 WHERE route_id = $1', [
      other.route_id,
    ]);
    const rows = await everyRow();
    const from = logLines.length;
    const res = await postEdit(plan.plan.plan_id, {
      ...bodyOf(c),
      expected_version: plan.plan.version,
    });
    expect([res.status, res.body]).toEqual([500, { error: undone }]);
    expect(await everyRow()).toEqual(rows);
    const line = logLines
      .slice(from)
      .map((l) => JSON.parse(l) as { log?: string })
      .find((l) => l.log === 'OBS-L5');
    expect(line).toMatchObject({ level: 'error', validator: 'failed', kind: 'move' });
  });
});

describe('refusals: a clear text, and nothing changes', () => {
  it('a second trip back after 22:00 is 422 ERR-PLAN-03 naming the tanker (BR-23)', async () => {
    const second = plan.routes.find((r) => r.trip_no === 2)!;
    // Unloading takes 10 hours in the inputs of this plan.
    await suite.db.query(
      `UPDATE plan SET inputs = jsonb_set(inputs, '{params,unloadingBaseMin}', '600') WHERE plan_id = $1`,
      [plan.plan.plan_id],
    );
    const c = candidates().find((x) => x.to === second && x.from.tanker_id === second.tanker_id)!;
    const rows = await everyRow();
    const res = await postEdit(plan.plan.plan_id, {
      ...bodyOf(c),
      expected_version: plan.plan.version,
    });
    expect([res.status, res.body.error]).toEqual([
      422,
      {
        code: 'ERR-PLAN-03',
        message: formatMessage('ERR-PLAN-03', { tanker: second.tanker_id }, 'second_trip'),
      },
    ]);
    expect(await everyRow()).toEqual(rows);
  });

  it('another warehouse, a wrong place, an unknown ID or an old version', async () => {
    const { stop, from } = findMove(() => true);
    const other = plan.routes.find((r) => r.home_warehouse_id !== from.home_warehouse_id)!;
    const { version, plan_id } = plan.plan;
    const base = { stop_id: stop.stop_id, position: 1, expected_version: version };
    const reorder = { ...base, kind: 'reorder' };
    const move = { ...base, kind: 'move' };
    const rows = await everyRow();
    for (const [planId, body, status, code, field] of [
      [plan_id, { ...move, to_route_id: other.route_id }, 422, 'WARN-EDIT-01', undefined],
      [plan_id, { ...move, to_route_id: from.route_id }, 400, 'ERR-VAL-02', 'to_route_id'],
      [plan_id, { ...move, to_route_id: 'R-none' }, 404, 'ERR-API-01', undefined],
      [plan_id, { ...reorder, stop_id: 'S-none' }, 404, 'ERR-API-01', undefined],
      [plan_id, { ...reorder, position: 0 }, 400, 'ERR-VAL-02', 'position'],
      [plan_id, { ...reorder, position: from.stops.length + 1 }, 400, 'ERR-VAL-02', 'position'],
      ['PL-none', reorder, 404, 'ERR-API-01', undefined],
      [plan_id, { ...reorder, expected_version: version + 1 }, 409, 'ERR-API-03', undefined],
    ] as const) {
      const res = await postEdit(planId, body);
      expect([res.status, res.body.error.code, res.body.error.field]).toEqual([
        status,
        code,
        field,
      ]);
    }
    expect(await everyRow()).toEqual(rows);
  });

  it('a quantity edit is not available yet (Build 3)', async () => {
    const [stop] = stopsOf(plan);
    const res = await postEdit(plan.plan.plan_id, {
      kind: 'quantity',
      expected_version: plan.plan.version,
      stop_id: stop!.stop_id,
      fuel_type_id: 'P95',
      litres: 100,
    });
    expect([res.status, res.body.error]).toEqual([
      400,
      {
        code: 'ERR-VAL-02',
        message: 'Kind: quantity changes are not available yet',
        field: 'kind',
      },
    ]);
  });

  it('a decided plan, and a day whose resources alone are locked: 409 ERR-VAL-04', async () => {
    const { stop_id, stop_order } = stopsOf(plan)[0]!;
    const body = {
      kind: 'reorder',
      stop_id,
      position: stop_order,
      expected_version: plan.plan.version,
    };
    const locked = (on: boolean) =>
      suite.db.query('UPDATE resource_version SET locked = $2 WHERE delivery_day = $1', [DAY, on]);
    const refused = [409, { code: 'ERR-VAL-04', message: decidedText }];
    await locked(true);
    const first = await postEdit(plan.plan.plan_id, body);
    expect([first.status, first.body.error]).toEqual(refused);
    await suite.db.query(`ALTER TABLE resource_version DISABLE TRIGGER USER`);
    await locked(false);
    await suite.db.query(`ALTER TABLE resource_version ENABLE TRIGGER USER`);
    expect((await postEdit(plan.plan.plan_id, body)).status).toBe(200);
  });
  const decidedText = formatMessage('ERR-VAL-04', { day: '03 Nov 2026' });
});

describe('API-14 limits (FR-75, BR-28)', () => {
  const limits = async (planId: string, stop: string, fuel: string) =>
    get(`/${planId}/limits?stop=${encodeURIComponent(stop)}&fuel=${encodeURIComponent(fuel)}`);

  it('is ALG-07 for every fuel of every stop, on an optimal and an edited plan', async () => {
    const c = findMove((risks) => risks.some(ofType('RISK-01')));
    const edited = await edit(plan, bodyOf(c));
    for (const [view, result] of [
      [plan, optimal],
      [edited, calculated(optimal, engineMove(c))],
    ] as const)
      for (const stop of stopsOf(view))
        for (const { fuel_type_id } of stop.quantities) {
          const res = await limits(view.plan.plan_id, stop.stop_id, fuel_type_id);
          expect(res.status, JSON.stringify(res.body)).toBe(200);
          const limit = quantityLimit(problem, result, stop.station_id, fuel_type_id);
          expect(Limits.parse(res.body)).toMatchObject({
            max_l: limit.maxL,
            binding_limit: limit.binding,
            limits: {
              tanker: {
                tanker_id: limit.tanker.tankerId,
                capacity_l: limit.tanker.capacityL,
                assigned_other_l: limit.tanker.assignedOtherL,
                free_l: limit.tanker.freeL,
              },
              tank: { free_storage_l: limit.tank!.freeL },
              warehouse: {
                warehouse_id: limit.warehouse.warehouseId,
                remaining_l: limit.warehouse.freeL,
              },
            },
          });
          expect(res.body.hint).toContain(limit.maxL!.toLocaleString('en-US'));
        }
  });

  it('404 for an unknown plan or stop, and for a fuel not delivered there', async () => {
    const stop = stopsOf(plan).find((s) => s.quantities.length < fuelNames.length)!;
    const fuel = stop.quantities[0]!.fuel_type_id;
    const missing = fuelNames.find(([id]) => !stop.quantities.some((q) => q.fuel_type_id === id))!;
    for (const [planId, stopId, fuelId] of [
      ['PL-none', stop.stop_id, fuel],
      [plan.plan.plan_id, 'S-none', fuel],
      [plan.plan.plan_id, stop.stop_id, missing[0]],
      [plan.plan.plan_id, stop.stop_id, 'no\0fuel'],
    ] as const) {
      const res = await limits(planId, stopId, fuelId);
      expect([res.status, res.body.error.code]).toEqual([404, 'ERR-API-01']);
    }
  });
});

describe('a plan made before its inputs were kept, as PL-2211 (Q5)', () => {
  const message = "This plan can't be edited. Make a new plan first.";

  it('422 ERR-PLAN-03 for every edit and for the limits; a new plan can be made', async () => {
    await suite.db.query('UPDATE plan SET is_current = false WHERE delivery_day = $1', [DAY]);
    await suite.db.query(`UPDATE plan SET is_current = true WHERE plan_id = 'PL-2211'`);
    const seeded = (await get('/PL-2211')).body as PlanView;
    const [stop] = stopsOf(seeded);
    const rows = await everyRow();
    const base = { expected_version: seeded.plan.version };
    for (const body of [
      { ...base, kind: 'reorder', stop_id: stop!.stop_id, position: 1 },
      { ...base, kind: 'move', stop_id: stop!.stop_id, to_route_id: 'R-02', position: 1 },
      { ...base, kind: 'reset' },
    ]) {
      const res = await postEdit('PL-2211', body);
      expect([res.status, res.body.error]).toEqual([422, { code: 'ERR-PLAN-03', message }]);
    }
    const { fuel_type_id } = stop!.quantities[0]!;
    const res = await get(`/PL-2211/limits?stop=${stop!.stop_id}&fuel=${fuel_type_id}`);
    expect([res.status, res.body.error]).toEqual([422, { code: 'ERR-PLAN-03', message }]);
    expect(await everyRow()).toEqual(rows);
    await generate();
  });
});

describe('a decided plan', () => {
  it('409 ERR-VAL-04, before its version is looked at', async () => {
    const day = '2026-11-08';
    await copyResources(day);
    const made = await generate(day);
    await decide(day, 'decided');
    const rows = await everyRow();
    for (const expected_version of [made.plan.version, 99]) {
      const res = await postEdit(made.plan.plan_id, { kind: 'reset', expected_version });
      expect([res.status, res.body.error]).toEqual([
        409,
        { code: 'ERR-VAL-04', message: formatMessage('ERR-VAL-04', { day: '08 Nov 2026' }) },
      ]);
    }
    expect(await everyRow()).toEqual(rows);
  });
});
