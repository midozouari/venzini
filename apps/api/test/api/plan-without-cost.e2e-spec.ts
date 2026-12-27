// QA-P7-01: edits, decisions and their log entries on a plan whose cost is not known (ERR-DATA-03, SDD 5.9.5), through
// HTTP and PostgreSQL. The plan is valid; its costs are empty and never invented.
import type { PlanView } from '@venzini/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanningInputRepository } from '../../src/routing/planning-input.repository';
import { historyCalls } from '../support/history-calls';
import { moveOf, quantityOf, stopAt, stopsOf } from '../support/plan-bodies';
import { usePlanSuite } from '../support/plan-suite';

const { suite, startAgain, byId, edit, decide15, decide16 } = usePlanSuite({
  reuse: true,
  audit: true,
});
const { entry } = historyCalls(suite);

afterEach(() => vi.restoreAllMocks());

/** The column is NOT NULL today; the engine, the plan and the log accept a tanker without it (SDD 5.9.5). */
function withoutConsumption(tankerId: string): void {
  const inputs = suite.app.get(PlanningInputRepository);
  const read = inputs.read.bind(inputs);
  vi.spyOn(inputs, 'read').mockImplementation(async (...args) => {
    const real = await read(...args);
    return {
      ...real,
      tankers: real.tankers.map((t) =>
        t.tanker_id === tankerId ? { ...t, consumption_l_per_km: null as never } : t,
      ),
    };
  });
}

const PRICE = `key = 'fuel_price_usd_per_l'`;
/** Removes the fuel price from the parameters; the plans made meanwhile have no cost at all. */
async function withoutPrice(work: () => Promise<PlanView>): Promise<PlanView> {
  await suite.db.query(`CREATE TEMP TABLE kept_price AS SELECT * FROM parameter WHERE ${PRICE}`);
  await suite.db.query(`DELETE FROM parameter WHERE ${PRICE}`);
  try {
    return await work();
  } finally {
    await suite.db.query('INSERT INTO parameter SELECT * FROM kept_price');
    await suite.db.query('DROP TABLE kept_price');
  }
}

/** What a trip is, whatever its IDs. */
const tripsOf = (v: PlanView) =>
  v.routes.map((r) => ({
    tanker: [r.tanker_id, r.trip_no, r.driver.driver_id],
    times: [r.est_departure, r.est_return],
    totals: r.totals,
    stops: r.stops.map((s) => [s.station_id, s.est_arrival, s.quantities]),
  }));

const NO_COST = { cost_optimal: null, cost_new: null, cost_diff: null, cost_diff_pct: null };
const NO_LOGGED_COST = {
  cost_optimal: null,
  cost_final: null,
  cost_diff_usd: null,
  cost_diff_pct: null,
};

describe.each([
  {
    name: 'one planned tanker has no consumption',
    note: /consumption of tanker T-\d+/,
    hasPrice: true,
    make: async () => {
      withoutConsumption((await startAgain()).routes[0]!.tanker_id);
      return startAgain();
    },
  },
  {
    name: 'the fuel has no price',
    note: /fuel price/,
    hasPrice: false,
    make: () => withoutPrice(startAgain),
  },
])('a plan without a known cost: $name', ({ note, hasPrice, make }) => {
  let plan: PlanView;
  beforeEach(async () => {
    plan = await make();
  });

  it('has empty costs and says what is missing', () => {
    expect(plan.plan.totals.cost_usd).toBeNull();
    expect(plan.cost_note).toMatch(note);
    const unknown = plan.routes.filter((r) => r.totals.cost_usd === null);
    expect(unknown.length).toBeGreaterThan(0);
    // Without the price no trip has a cost; without a consumption, only the trips of that tanker have none.
    if (hasPrice) {
      expect(unknown.length).toBeLessThan(plan.routes.length);
      for (const r of unknown) expect(plan.cost_note).toContain(r.tanker_id);
    } else expect(unknown).toHaveLength(plan.routes.length);
  });

  it('a move, the move back, the approval and its entry', async () => {
    const move = moveOf(plan);
    const from = plan.routes.find((r) => r.stops.some((s) => s.stop_id === move.stop_id))!;
    const { station_id } = from.stops[0]!;
    const moved = await edit(plan, move);
    expect(moved.plan.totals.cost_usd).toBeNull();
    expect(moved.comparison).toMatchObject(NO_COST);
    expect(moved.comparison!.why).toBeNull();
    expect(moved.risks.map((r) => r.type)).not.toContain('RISK-07');

    const home = moved.routes.find(
      (r) => r.tanker_id === from.tanker_id && r.trip_no === from.trip_no,
    )!;
    const back = await edit(moved, {
      kind: 'move',
      stop_id: stopAt(moved, station_id)!.stop_id,
      to_route_id: home.route_id,
      position: 1,
    });
    expect(tripsOf(back)).toEqual(tripsOf(plan));
    expect(back.comparison).toMatchObject({ ...NO_COST, km_diff_pct: 0, minutes_diff_pct: 0 });
    expect(back.risks).toEqual([]);

    const { answer, view } = await decide15(back, station_id, 'approve');
    expect(stopAt(view, station_id)!.decision_status).toBe('approved');
    const logged = await entry(answer.log_entry_ids[0]!);
    expect(logged).toMatchObject({
      ...NO_LOGGED_COST,
      decision: 'approved',
      station_id,
      was_edited: true,
      plan_label: 'modified',
      risks_shown: [],
    });
    expect(logged.edits.map((e) => (e as { kind: string }).kind)).toEqual(['move', 'move']);
  });

  it('approved as recommended: no cost and no difference of 0 in any entry', async () => {
    const { answer } = await decide16(plan, 'approve_all');
    for (const id of answer.log_entry_ids)
      expect(await entry(id)).toMatchObject({ ...NO_LOGGED_COST, plan_label: 'as recommended' });
    const whole = await entry(answer.log_entry_ids.at(-1)!);
    expect(whole).toMatchObject({ scope: 'plan', final_version: { total_cost_usd: null } });
  });

  it('a quantity edit: the litres are set', async () => {
    const body = quantityOf(plan);
    const { station_id } = stopsOf(plan)[0]!;
    const next = await edit(plan, body);
    expect(
      stopAt(next, station_id)!.quantities.find((q) => q.fuel_type_id === body.fuel_type_id),
    ).toMatchObject({ final_l: body.litres });
    // With its price back, the new plan of the second case has a cost again.
    expect(next.plan.totals.cost_usd === null).toBe(hasPrice);
  });

  it('a rejection: a new plan, and an entry without costs', async () => {
    const { station_id } = stopsOf(plan)[1]!;
    const { answer, view } = await decide15(plan, station_id, 'reject');
    expect(stopAt(view, station_id)).toBeUndefined();
    expect(stopAt(await byId(plan.plan.plan_id), station_id)!.decision_status).toBe('rejected');
    expect(await entry(answer.log_entry_ids[0]!)).toMatchObject({
      ...NO_LOGGED_COST,
      decision: 'rejected',
      station_id,
      plan_label: 'not dispatched',
    });
  });
});
