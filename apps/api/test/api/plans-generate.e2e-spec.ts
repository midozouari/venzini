// P6-T5 API-11, API-12 and API-P2 (UC-05; SRS FR-11, FR-12, FR-25, FR-27, FR-35 to FR-42, FR-78, AC-16; SDD
// 5.6.4, SM-01) through HTTP, the real engine and the seeded PostgreSQL. Races and failures: plans-races.
// Each group uses its own delivery day, so no test depends on another one's plans.
import { formatMessage, PlanNotes, PlanView, Resources } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { editedRows } from '../../src/routing/plan-rows';
import { PlanRepository } from '../../src/routing/plan.repository';
import { storedResult } from '../../src/routing/stored-result';
import { readable } from '../ai/plan-rows-kit';
import { DAY, usePlanSuite } from '../support/plan-suite';

const plans = usePlanSuite();
const { suite, solver, generate, post, get, copyResources, saveResources, decide, everyRow } =
  plans;

const LAST_DAY = '2026-11-09';
const stopsOf = (v: PlanView) => v.routes.flatMap((r) => r.stops);
/** Minutes after 00:00 Tunis time (UTC+01:00) of the delivery day. */
const tunisMin = (iso: string, day = DAY) =>
  (Date.parse(iso) - Date.parse(`${day}T00:00:00+01:00`)) / 60_000;
const sumCents = (v: PlanView) =>
  v.routes.reduce((sum, r) => sum + Math.round(r.totals.cost_usd! * 100), 0);
/** A plan without what a new generation always changes: its IDs. */
const withoutIds = (v: PlanView) => ({
  ...v,
  plan: { ...v.plan, plan_id: '' },
  routes: v.routes.map((r) => ({
    ...r,
    route_id: '',
    stops: r.stops.map((s) => ({ ...s, stop_id: '' })),
  })),
});

/** P7: the stored rows give back the engine's result, and that result gives the same rows. */
async function expectReadBack(planId: string): Promise<void> {
  const repository = suite.app.get(PlanRepository);
  const { plan, basis } = await repository.snapshot(async (tx) => ({
    plan: (await repository.find(planId, tx))!,
    basis: (await repository.basis(planId, tx))!,
  }));
  const result = storedResult(plan, basis.inputs!);
  expect(readable(result)).toEqual(readable(solver.result));
  const { time_limited, unserved, notes, routes } = plan;
  expect(editedRows(plan.delivery_day, plan, result)).toEqual({
    time_limited,
    unserved,
    notes,
    total_km: plan.total_km,
    total_minutes: plan.total_minutes,
    total_litres: plan.total_litres,
    total_cost_usd: plan.total_cost_usd,
    routes,
  });
}

describe('API-11 on SC-01 (03 Nov 2026)', () => {
  let made: PlanView;

  it('gives the plan of docs/ai-evaluation.md: 19 stations, 8 trips, 174.27 km, $121.345', async () => {
    made = await generate();
    expect(stopsOf(made)).toHaveLength(19);
    expect(made.routes).toHaveLength(8);
    expect(made.plan.totals.km).toBe(174.27);
    const stored = await suite.db.query('SELECT total_cost_usd FROM plan WHERE plan_id = $1', [
      made.plan.plan_id,
    ]);
    expect(stored.rows).toEqual([{ total_cost_usd: '121.345' }]);
    expect(made.unserved).toEqual([]);
    expect(made.plan).toMatchObject({
      delivery_day: DAY,
      kind: 'optimal',
      parent_plan_id: null,
      status: 'draft',
      version: 1,
      resources_changed: false,
      time_limited: false,
    });
    expect(made.comparison).toBeNull();
  });

  it('rows → result → rows gives the same plan, from the database (P7)', async () => {
    await expectReadBack(made.plan.plan_id);
  });

  it('the shown total is the sum of the shown route costs (AC-16)', () => {
    expect(Math.round(made.plan.totals.cost_usd! * 100)).toBe(sumCents(made));
  });

  it('keeps the problem it was calculated from, exactly, and never shows it (P7)', async () => {
    const plans = suite.app.get(PlanRepository);
    const basis = await plans.snapshot((tx) => plans.basis(made.plan.plan_id, tx));
    expect(basis).toStrictEqual({
      inputs: solver.problem,
      constraints: { fixed: [], rejected: [] },
    });
    const body = (await get(`/${made.plan.plan_id}`)).body as object;
    expect(Object.keys(body)).not.toContain('inputs');
    expect(JSON.stringify(body)).not.toContain('kmHundredths');
    expect(await plans.snapshot((tx) => plans.basis('PL-none', tx))).toBeNull();
    // The seeded draft was made before the column: it has none (docs/phase-7-plan.md, Q5).
    const seeded = await plans.snapshot((tx) => plans.basis('PL-2211', tx));
    expect(seeded?.inputs).toBeNull();
  });

  it('what is read back equals what the engine calculated, field by field', async () => {
    const { result } = solver;
    const read = PlanView.parse((await get(`/${made.plan.plan_id}`)).body);
    expect(read).toEqual(made);
    expect(read.plan.totals).toMatchObject({
      km: result.totals.kmHundredths / 100,
      minutes: result.totals.minutes,
      litres: result.totals.litres,
    });
    expect(
      read.routes.map((r) => ({
        tankerId: r.tanker_id,
        tripNo: r.trip_no,
        driverId: r.driver.driver_id,
        warehouseId: r.home_warehouse_id,
        departureMin: tunisMin(r.est_departure),
        returnMin: tunisMin(r.est_return),
        kmHundredths: Math.round(r.totals.km * 100),
        minutes: r.totals.minutes,
        litres: r.totals.litres,
        shownUsd: r.totals.cost_usd,
        segments: r.segments.map((g) => ({ ...g, km: Math.round(g.km * 100) })),
        compartments: r.load.compartments,
        stops: r.stops.map((x) => ({
          stationId: x.station_id,
          order: x.stop_order,
          arrivalMin: tunisMin(x.est_arrival),
          waitMin: x.wait_min,
          quantities: Object.fromEntries(x.quantities.map((q) => [q.fuel_type_id, q.final_l])),
        })),
      })),
    ).toEqual(
      result.routes.map((r) => ({
        tankerId: r.tankerId,
        tripNo: r.tripNo,
        driverId: r.driverId,
        warehouseId: r.warehouseId,
        departureMin: r.departureMin,
        returnMin: r.returnMin,
        kmHundredths: r.kmHundredths,
        minutes: r.minutes,
        litres: r.litres,
        shownUsd: r.cost!.shownUsd,
        segments: r.segments.map((g) => ({
          from: g.from,
          to: g.to,
          km: g.kmHundredths,
          minutes: g.minutes,
        })),
        compartments: r.compartments.map((c) => ({
          position: c.position,
          size_l: c.sizeL,
          fuel_type_id: c.fuelTypeId,
          litres: c.litres,
        })),
        stops: r.stops.map((x) => ({
          stationId: x.stationId,
          order: x.order,
          arrivalMin: x.arrivalMin,
          waitMin: x.waitMin,
          quantities: Object.fromEntries(x.quantities.map((q) => [q.fuelTypeId, q.litres])),
        })),
      })),
    );
    const costs = await suite.db.query<{ cost_usd: string }>(
      'SELECT cost_usd FROM route WHERE plan_id = $1 ORDER BY tanker_id, trip_no',
      [made.plan.plan_id],
    );
    expect(costs.rows.map((r) => Number(r.cost_usd))).toEqual(
      result.routes.map((r) => r.cost!.storedUsd),
    );
  });

  it('shows the risk and hours of API-09, and a reason for every stop (FR-27)', async () => {
    const network = (
      await suite
        .http()
        .get('/api/v1/network')
        .set('Cookie', await suite.loginAs('manager'))
    ).body as {
      stations: {
        station_id: string;
        risk_level: string;
        tanks: { hours_to_stockout: number | null }[];
      }[];
    };
    for (const stop of stopsOf(made)) {
      const station = network.stations.find((x) => x.station_id === stop.station_id)!;
      const hours = station.tanks.flatMap((t) => t.hours_to_stockout ?? []);
      expect(stop.risk_level, stop.station_id).toBe(station.risk_level);
      expect(stop.hours_to_stockout).toBe(hours.length > 0 ? Math.min(...hours) : null);
      expect(stop.reason).toContain(`${stop.station_id} is ${stop.risk_level} risk`);
    }
  });

  it('notes the station without a level and the forecast from similar stations (FR-14, FR-83)', () => {
    expect(made.data_unavailable).toEqual([
      { station_id: 'ST017', code: 'ERR-DATA-01', reason: 'No tank level' },
    ]);
    expect(made.fallback_forecast.length).toBeGreaterThan(0);
    for (const f of made.fallback_forecast) expect(f.station_id).toBe('ST020');
  });

  it('the same inputs give the same plan, except its IDs (TC-REL-01); the old one stays stored', async () => {
    const again = await generate();
    expect(again.plan.plan_id).not.toBe(made.plan.plan_id);
    expect(withoutIds(again)).toEqual(withoutIds(made));
    const old = PlanView.parse((await get(`/${made.plan.plan_id}`)).body);
    expect(old).toEqual(made);
    const { rows } = await suite.db.query(
      'SELECT plan_id FROM plan WHERE delivery_day = $1 AND is_current',
      [DAY],
    );
    expect(rows).toEqual([{ plan_id: again.plan.plan_id }]);
  });

  it('records what it was made from: data and model versions, the manager (TBL-18)', async () => {
    const { rows } = await suite.db.query(
      `SELECT p.data_version, p.model_versions, u.login FROM plan p
         JOIN app_user u ON u.id = p.created_by WHERE plan_id = $1`,
      [made.plan.plan_id],
    );
    expect(rows).toEqual([
      {
        data_version: expect.stringMatching(/^dv-[0-9a-f]{32}$/) as string,
        model_versions: {
          forecast: 'fc-stat-1.0.0',
          risk: 'alg03-1.0.0',
          routing: 'alg04-1.0.0',
          cost: 'alg05-1.0.0',
          templates: 'tpl-1.5.0',
        },
        login: 'sara.m',
      },
    ]);
  });
});

describe('API-12 and API-P2', () => {
  it('404 ERR-API-01 for an unknown ID and for a day without a plan; 400 without a day', async () => {
    for (const path of ['/PL-9999', '/%00', '?day=2026-12-01']) {
      const res = await get(path);
      expect([res.status, res.body.error.code], path).toEqual([404, 'ERR-API-01']);
    }
    const res = await get('');
    expect([res.status, res.body.error.code, res.body.error.field]).toEqual([
      400,
      'ERR-VAL-01',
      'day',
    ]);
  });

  it('reads every plan of the seed, the decided history included', async () => {
    const { rows } = await suite.db.query<{ plan_id: string }>('SELECT plan_id FROM plan');
    expect(rows.length).toBeGreaterThan(5);
    for (const { plan_id } of rows) {
      const res = await get(`/${plan_id}`);
      expect(res.status, plan_id).toBe(200);
      expect(PlanView.parse(res.body).plan.plan_id).toBe(plan_id);
    }
  });
});

describe('the delivery days a plan can be made for (Entry 119)', () => {
  it.each(['2026-11-02', '2026-11-10', '2026-11-01'])(
    '%s is refused, naming the field',
    async (day) => {
      const res = await post(day);
      expect(res.status).toBe(400);
      expect(res.body.error).toEqual({
        code: 'ERR-VAL-02',
        field: 'delivery_day',
        message: 'Delivery day: must be between 03 Nov 2026 and 09 Nov 2026',
      });
    },
  );

  it('the last day is allowed: ERR-PLAN-02 without resources, a plan with them', async () => {
    const none = await post(LAST_DAY);
    expect([none.status, none.body.error.message]).toEqual([
      422,
      formatMessage('ERR-PLAN-02', { day: '09 Nov 2026' }),
    ]);
    await copyResources(LAST_DAY);
    const plan = await generate(LAST_DAY);
    expect(plan.plan.delivery_day).toBe(LAST_DAY);
    for (const r of plan.routes)
      expect(tunisMin(r.est_departure, LAST_DAY)).toBeGreaterThanOrEqual(300);
  });

  it('counts the hours from the delivery day in the routing, and shows those of API-09', async () => {
    await generate(DAY);
    const first = solver.problem.stations;
    const last = await generate(LAST_DAY);
    for (const s of solver.problem.stations) {
      const before = first.find((x) => x.stationId === s.stationId)!;
      if (before.hoursToStockout === null) expect(s.stockoutMin).toBeNull();
      else expect(s.stockoutMin).toBeCloseTo((before.hoursToStockout - 6 * 24) * 60, 6);
      const stop = stopsOf(last).find((x) => x.station_id === s.stationId);
      if (stop && before.hoursToStockout !== null)
        expect(stop.hours_to_stockout).toBe(Math.floor(before.hoursToStockout * 10) / 10);
    }
  });
});

describe('ERR-PLAN-01 names what is missing (FR-39); nothing is stored', () => {
  const day = '2026-11-08';
  const off = (r: Resources) => ({
    tankers: r.tankers.map((t) => ({ tanker_id: t.tanker_id, available: false })),
    drivers: r.drivers.map((d) => ({ driver_id: d.driver_id, available: false })),
    stock: r.stock.map((s) => ({ ...s, stock_l: 0 })),
  });

  it('no tankers, then no drivers either, then no stock either', async () => {
    await copyResources(day);
    const res = await suite
      .http()
      .get(`/api/v1/resources/${day}`)
      .set('Cookie', await suite.loginAs('manager'));
    const none = off(Resources.parse(res.body));
    const plansBefore = (await everyRow()).plan;
    for (const [change, words] of [
      [{ tankers: none.tankers }, 'no tankers'],
      [{ drivers: none.drivers }, 'no tankers and no drivers'],
      [{ stock: none.stock }, 'no tankers and no drivers and no fuel stock at any warehouse'],
    ] as const) {
      await saveResources(day, change);
      const refused = await post(day);
      expect([refused.status, refused.body.error.code]).toEqual([422, 'ERR-PLAN-01']);
      expect(refused.body.error.message).toBe(`No plan can be made: ${words} for 08 Nov 2026.`);
    }
    expect((await everyRow()).plan).toEqual(plansBefore);
  });
});

describe('carry-over (Eq. 16, FR-25, FR-38) and SM-01', () => {
  const [day, next] = ['2026-11-04', '2026-11-05'] as const;
  const ranks = () => solver.problem.stations.map((s) => s.stationId);
  let left: string[];

  it('a draft of the day before carries nothing over', async () => {
    await copyResources(day);
    await copyResources(next);
    await saveResources(day, {
      drivers: ['D-01', 'D-02'].map((driver_id) => ({ driver_id, available: false })),
    });
    const short = await generate(day);
    const visited = new Set(stopsOf(short).map((s) => s.station_id));
    left = [...new Set(short.unserved.map((u) => u.station_id))].filter((s) => !visited.has(s));
    expect(left.length).toBeGreaterThan(0);
    for (const u of short.unserved) expect(u.reason.trim()).not.toBe('');
    await generate(next);
  });

  it('once decided, the stations it left unserved move up in the next day', async () => {
    const before = ranks();
    await decide(day, 'decided');
    await generate(next);
    const after = ranks();
    expect(after).not.toEqual(before);
    const byId = (ids: string[]) => ids.toSorted((a, b) => a.localeCompare(b));
    expect(byId(after)).toEqual(byId(before));
    const risk = new Map(solver.problem.stations.map((s) => [s.stationId, s.riskLevel]));
    // Within each risk level of that day, every carried-over station comes before the others.
    for (const level of ['high', 'medium', 'low']) {
      const carried = after.filter((s) => risk.get(s) === level).map((s) => left.includes(s));
      expect(carried, level).toEqual([...carried].sort((a, b) => Number(b) - Number(a)));
    }
    for (const s of left) expect(after.indexOf(s)).toBeLessThanOrEqual(before.indexOf(s));
  });

  it('a decided day is refused and every stored row is unchanged', async () => {
    const rows = await everyRow();
    const res = await post(day);
    expect([res.status, res.body.error]).toEqual([
      409,
      { code: 'ERR-VAL-04', message: formatMessage('ERR-VAL-04', { day: '04 Nov 2026' }) },
    ]);
    expect(await everyRow()).toEqual(rows);
  });

  it('a partly decided day is refused with its own text, and every approval is kept', async () => {
    await decide(next, 'partly_decided');
    const rows = await everyRow();
    const res = await post(next);
    expect([res.status, res.body.error]).toEqual([
      409,
      {
        code: 'ERR-VAL-04',
        message:
          "Some deliveries for 05 Nov 2026 are already decided, so a new plan can't be generated.",
      },
    ]);
    expect(await everyRow()).toEqual(rows);
  });

  it('an edited plan is replaced by a new draft and stays stored (API-11)', async () => {
    const day6 = '2026-11-06';
    await copyResources(day6);
    const first = await generate(day6);
    await suite.db.query("UPDATE plan SET status = 'edited', kind = 'edited' WHERE plan_id = $1", [
      first.plan.plan_id,
    ]);
    const second = await generate(day6);
    expect(second.plan.status).toBe('draft');
    expect((await get(`/${first.plan.plan_id}`)).body.plan.status).toBe('edited');
  });
});

describe('FR-11, FR-12: resources saved after the plan', () => {
  const day = '2026-11-07';

  it('the current draft shows resources_changed until it is generated again', async () => {
    await copyResources(day);
    const plan = await generate(day);
    await saveResources(day, { tankers: [{ tanker_id: 'T-01', available: false }] });
    const changed = PlanView.parse((await get(`?day=${day}`)).body);
    expect(changed).toEqual({ ...plan, plan: { ...plan.plan, resources_changed: true } });
    const again = await generate(day);
    expect(again.plan.resources_changed).toBe(false);
    expect(again.routes.map((r) => r.tanker_id)).not.toContain('T-01');
    expect((await get(`/${plan.plan.plan_id}`)).body.plan.resources_changed).toBe(false);
  });

  it('keeps the notes of a plan with little stock: partial deliveries and unserved fuels', async () => {
    await saveResources(day, {
      stock: ['WH-NOR', 'WH-RIV', 'WH-SUD'].map((warehouse_id) => ({
        warehouse_id,
        fuel_type_id: 'P95',
        stock_l: 9000,
      })),
      drivers: [{ driver_id: 'D-01', available: false }],
    });
    const plan = await generate(day);
    const { rows } = await suite.db.query<{ notes: unknown }>(
      'SELECT notes FROM plan WHERE plan_id = $1',
      [plan.plan.plan_id],
    );
    const notes = PlanNotes.parse(rows[0]!.notes);
    expect(plan.unserved.length).toBeGreaterThan(0);
    expect(plan.partly_served.length).toBeGreaterThan(0);
    expect(plan.partly_served).toEqual(notes.partly_served);
    expect(plan.unpaired_tankers).toEqual([...solver.result.unpairedTankers]);
    expect(plan.warehouse_fallbacks.map(({ reason: _reason, ...f }) => f)).toEqual(
      notes.warehouse_fallbacks,
    );
    // The codes behind the sentences of the unserved fuels, for the checks of an edit (P7).
    expect(notes.unserved_causes.map((u) => [u.station_id, u.fuel_type_id])).toEqual(
      plan.unserved.map((u) => [u.station_id, u.fuel_type_id]),
    );
    expect(notes.unserved_causes.some((u) => u.cause.code === 'no_stock')).toBe(true);
    await expectReadBack(plan.plan.plan_id);
  });
});

it('the 7th generation within a minute is 429 ERR-API-02 (SDD 5.6.1)', async () => {
  const statuses: number[] = [];
  for (let i = 0; i < 7; i++) statuses.push((await post('2026-11-02')).status);
  expect(statuses).toEqual([400, 400, 400, 400, 400, 400, 429]);
});
