// P7 NFR-01, the API's part of a reorder or a move: 100 scripted edits through API-13 on the seeded plan (SC-01) and
// on a plan of 100 stations (the NFR-24 size), against the budget of 250 ms at the 95th percentile (of the 1 s of
// NFR-01; the rest is for the browser). HTTP, both transactions and the checks included. Local measurement,
// reported and not asserted. Run: pnpm --filter @venzini/api perf:edits (needs pnpm db:up).
import { performance } from 'node:perf_hooks';
import type { Limits, PlanView } from '@venzini/contracts';
import { rngFor } from '@venzini/sample-data';
import { expect, it } from 'vitest';
import type { RoutingProblem } from '../../src/routing/engine/routing-types';
import { createPlanner } from '../../src/routing/plan-engine';
import { PlanRepository } from '../../src/routing/plan.repository';
import { FixedClock } from '../../src/testing/fixed-clock';
import { rowsOf } from '../ai/plan-rows-kit';
import { useApiSuite } from '../support/api-suite';
import { DAY, planCalls } from '../support/plan-suite';
import { resetRateLimits } from '../support/test-app';
import { nfr24, quantile } from './routing-perf-kit';

const EDITS = 100;
const BUDGET_MS = 250;

const suite = useApiSuite({ clock: new FixedClock('2026-11-02T07:00:00.000Z') });
const { generate, get, postEdit } = planCalls(suite);

/** A reorder or a move inside a warehouse, drawn from the plan as it is now. */
function someEdit(view: PlanView, rng: ReturnType<typeof rngFor>): object {
  const from = rng.pick(view.routes.filter((r) => r.stops.length > 0));
  const { stop_id, stop_order } = rng.pick(from.stops);
  const to = rng.pick(view.routes.filter((r) => r.home_warehouse_id === from.home_warehouse_id));
  const expected_version = view.plan.version;
  if (to !== from) {
    const position = rng.int(1, to.stops.length + 1);
    return { kind: 'move', expected_version, stop_id, to_route_id: to.route_id, position };
  }
  const position = (stop_order % from.stops.length) + 1;
  return { kind: 'reorder', expected_version, stop_id, position };
}

async function measure(label: string, start: PlanView): Promise<void> {
  const rng = rngFor('edit-speed', start.plan.delivery_day);
  const ms: number[] = [];
  let view = start;
  let refused = 0;
  while (ms.length < EDITS) {
    resetRateLimits(suite.app); // 120 requests per minute otherwise
    const body = someEdit(view, rng);
    const from = performance.now();
    const res = await postEdit(view.plan.plan_id, body);
    const took = performance.now() - from;
    if (res.status === 422) {
      refused++; // a second trip after 22:00: not an edit
      continue;
    }
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const next = res.body as PlanView;
    if (next.plan.version === view.plan.version) continue; // dropped where it was: nothing to calculate
    ms.push(took);
    view = next;
  }
  console.log(
    JSON.stringify({
      label,
      stations: view.routes.flatMap((r) => r.stops).length,
      routes: view.routes.length,
      budget_p95_ms: BUDGET_MS,
      edits: ms.length,
      refused,
      median_ms: Math.round(quantile(ms, 0.5)),
      p95_ms: Math.round(quantile(ms, 0.95)),
      max_ms: Math.round(Math.max(...ms)),
      first_ms: Math.round(ms[0]!), // the edit that copies the plan
    }),
  );
}

/** Puts the points, tankers and drivers of a problem in the database, so that its plan can be stored. */
async function addNetwork(problem: RoutingProblem): Promise<void> {
  const json = (rows: object[]) => [JSON.stringify(rows)];
  await suite.db.query(
    `INSERT INTO warehouse (warehouse_id, name, latitude, longitude, source)
       SELECT id, id, 36.8, 10.1, 'simulated' FROM jsonb_to_recordset($1::jsonb) AS w(id text)`,
    json(problem.warehouses.map((w) => ({ id: w.warehouseId }))),
  );
  await suite.db.query(
    `INSERT INTO station (station_id, name, latitude, longitude, region, window_open, window_close, source)
       SELECT id, id, 36.8, 10.1, 'Test', '05:00', '20:00', 'simulated'
         FROM jsonb_to_recordset($1::jsonb) AS s(id text)`,
    json(problem.stations.map((s) => ({ id: s.stationId }))),
  );
  await suite.db.query('BEGIN'); // a tanker and its compartments are checked together, at COMMIT
  await suite.db.query(
    `INSERT INTO tanker (tanker_id, capacity_l, consumption_l_per_km, home_warehouse_id, source)
       SELECT id, capacity, consumption, home, 'simulated'
         FROM jsonb_to_recordset($1::jsonb)
           AS t(id text, capacity int, consumption numeric, home text)`,
    json(
      problem.tankers.map((t) => ({
        id: t.tankerId,
        capacity: t.compartments.reduce((sum, c) => sum + c.sizeL, 0),
        consumption: t.consumptionLPerKm,
        home: t.homeWarehouseId,
      })),
    ),
  );
  await suite.db.query(
    `INSERT INTO tanker_compartment (tanker_id, position, size_l)
       SELECT id, position, size FROM jsonb_to_recordset($1::jsonb)
         AS c(id text, position int, size int)`,
    json(
      problem.tankers.flatMap((t) =>
        t.compartments.map((c) => ({ id: t.tankerId, position: c.position, size: c.sizeL })),
      ),
    ),
  );
  await suite.db.query('COMMIT');
  await suite.db.query(
    `INSERT INTO driver (driver_id, full_name, home_warehouse_id)
       SELECT id, id, home FROM jsonb_to_recordset($1::jsonb) AS d(id text, home text)`,
    json(problem.drivers.map((d) => ({ id: d.driverId, home: d.homeWarehouseId }))),
  );
}

it('NFR-01: 100 edits of the seeded plan', async () => {
  await measure('NFR-01 API-13, SC-01', await generate());
});

it('NFR-19: 30 quantity edits of the seeded plan, each a new plan (budget 10 s)', async () => {
  const rng = rngFor('quantity-speed', DAY);
  const ms: number[] = [];
  let view = await generate();
  while (ms.length < 30) {
    resetRateLimits(suite.app);
    const { stop_id, quantities } = rng.pick(view.routes.flatMap((r) => r.stops));
    const { fuel_type_id } = rng.pick(quantities);
    const query = `?stop=${stop_id}&fuel=${fuel_type_id}`;
    const { max_l } = (await get(`/${view.plan.plan_id}/limits${query}`)).body as Limits;
    const from = performance.now();
    const res = await postEdit(view.plan.plan_id, {
      kind: 'quantity',
      expected_version: view.plan.version,
      stop_id,
      fuel_type_id,
      litres: rng.int(1, max_l!),
    });
    ms.push(performance.now() - from);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    view = res.body as PlanView;
  }
  console.log(
    JSON.stringify({
      label: 'NFR-19 API-13 quantity, SC-01',
      edits: ms.length,
      median_ms: Math.round(quantile(ms, 0.5)),
      p95_ms: Math.round(quantile(ms, 0.95)),
      max_ms: Math.round(Math.max(...ms)),
    }),
  );
});

it('NFR-01: 100 edits of a plan of 100 stations', async () => {
  const network = nfr24(0);
  // The kit ranks from 0; a stored plan ranks from 1 (FR-22).
  const stations = network.stations.map((s) => ({ ...s, rank: s.rank + 1 }));
  const problem: RoutingProblem = { ...network, stations };
  await addNetwork(problem);
  const outcome = createPlanner().solve(problem, { maxEvals: 20_000 });
  if (outcome.kind !== 'plan') throw new Error('expected a plan');
  const day = '2026-11-05';
  const { rows } = await suite.db.query<{ version: string; manager: string }>(
    `SELECT (SELECT resource_version_id FROM resource_version WHERE delivery_day = $1
              ORDER BY version_no DESC LIMIT 1) AS version,
            (SELECT id FROM app_user WHERE login = 'sara.m') AS manager`,
    [DAY],
  );
  const plans = suite.app.get(PlanRepository);
  await plans.transaction((tx) =>
    plans.replaceCurrent(
      tx,
      {
        delivery_day: day,
        kind: 'optimal',
        parent_plan_id: null,
        status: 'draft',
        version: 1,
        constraints: { fixed: [], rejected: [] },
        resource_version_id: rows[0]!.version,
        data_version: 'dv-speed',
        model_versions: {},
        created_by: rows[0]!.manager,
        created_at: new Date('2026-11-02T07:00:00.000Z'),
        inputs: problem,
      },
      rowsOf(problem, outcome.result, day),
    ),
  );
  await measure('NFR-01 API-13, 100 stations', (await get(`?day=${day}`)).body as PlanView);
});
