// P6-T5: what the plan API tests share. The real engine runs, on the main thread,
// behind a PlanSolver a test can watch (the worker thread has its own file, plans-worker.e2e-spec.ts): do
// something while the calculation is running, change its result, and see the problem and result it had.
import { CSRF_HEADER, CSRF_VALUE, PlanView } from '@venzini/contracts';
import { expect } from 'vitest';
import { Alg05CostCalculator } from '../../src/cost/engine/cost-calculator';
import type {
  PlanOutcome,
  RoutingProblem,
  RoutingResult,
} from '../../src/routing/engine/routing-types';
import { plannerFactory } from '../../src/routing/plan-engine';
import { PlanSolver } from '../../src/routing/plan-solver';
import { FixedClock } from '../../src/testing/fixed-clock';
import { type ApiSuite, type Role, useApiSuite } from './api-suite';

export const DAY = '2026-11-03';

const engine = plannerFactory(new Alg05CostCalculator());

export class WatchedSolver {
  /** Runs once, while the next calculation is running. */
  during: (() => Promise<unknown>) | null = null;
  /** Changes the result of the next calculation only. */
  change: ((result: RoutingResult) => RoutingResult) | null = null;
  problem!: RoutingProblem;
  result!: RoutingResult;

  async solve(problem: RoutingProblem): Promise<PlanOutcome> {
    const { during, change } = this;
    this.during = null;
    this.change = null;
    await during?.();
    const outcome = engine.solve(problem);
    if (outcome.kind !== 'plan') return outcome;
    this.problem = problem;
    this.result = change ? change(outcome.result) : outcome.result;
    return { kind: 'plan', result: this.result };
  }
}

export function usePlanSuite(options: { logLines?: string[] } = {}) {
  const solver = new WatchedSolver();
  const suite = useApiSuite({
    clock: new FixedClock('2026-11-02T07:00:00.000Z'),
    configure: (b) => b.overrideProvider(PlanSolver).useValue(solver),
    ...options,
  });
  return { suite, solver, ...planCalls(suite) };
}

/** The calls alone, for a suite whose plans run in the real worker thread. */
export function planCalls(suite: ApiSuite) {
  const post = async (day: string, as: Role = 'manager') =>
    suite
      .http()
      .post('/api/v1/plans')
      .set(CSRF_HEADER, CSRF_VALUE)
      .set('Cookie', await suite.loginAs(as))
      .send({ delivery_day: day });

  const get = async (path: string) =>
    suite
      .http()
      .get(`/api/v1/plans${path}`)
      .set('Cookie', await suite.loginAs('manager'));

  /** API-07: saves rows of a day through the API as the dispatcher. */
  const saveResources = async (day: string, body: object): Promise<void> => {
    const res = await suite
      .http()
      .put(`/api/v1/resources/${day}`)
      .set(CSRF_HEADER, CSRF_VALUE)
      .set('Cookie', await suite.loginAs('dispatcher'))
      .send({ tankers: [], drivers: [], stock: [], ...body });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  };

  return {
    post,
    get,
    saveResources,

    /** Generates a plan that must succeed. */
    async generate(day = DAY): Promise<PlanView> {
      const res = await post(day);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return PlanView.parse(res.body);
    },

    /** Gives a day the resources of 03 Nov, as a first save with every row would. */
    async copyResources(day: string): Promise<void> {
      const { rows } = await suite.db.query<{ body: object }>(
        `WITH v AS (SELECT resource_version_id AS id FROM resource_version
                     WHERE delivery_day = $1 ORDER BY version_no LIMIT 1)
         SELECT json_build_object(
           'tankers', (SELECT json_agg(json_build_object('tanker_id', tanker_id, 'available', available))
                         FROM tanker_availability, v WHERE resource_version_id = v.id),
           'drivers', (SELECT json_agg(json_build_object('driver_id', driver_id, 'available', available))
                         FROM driver_availability, v WHERE resource_version_id = v.id),
           'stock', (SELECT json_agg(json_build_object('warehouse_id', warehouse_id,
                              'fuel_type_id', fuel_type_id, 'stock_l', stock_l))
                       FROM warehouse_stock, v WHERE resource_version_id = v.id)) AS body`,
        [DAY],
      );
      await saveResources(day, rows[0]!.body);
    },

    /** Decides the day's current plan in SQL, as API-15 and API-16 will (Phase 7). */
    async decide(day: string, status: 'decided' | 'partly_decided'): Promise<void> {
      await suite.db.query('BEGIN');
      await suite.db.query(
        `UPDATE stop SET decision_status = 'approved', decided_at = now()
          WHERE plan_id = (SELECT plan_id FROM plan WHERE delivery_day = $1 AND is_current)
            AND ($2 = 'decided' OR stop_order = 1)`,
        [day, status],
      );
      if (status === 'decided')
        await suite.db.query('UPDATE resource_version SET locked = true WHERE delivery_day = $1', [
          day,
        ]);
      await suite.db.query(
        'UPDATE plan SET status = $2::plan_status WHERE delivery_day = $1 AND is_current',
        [day, status],
      );
      await suite.db.query('COMMIT');
    },

    /** Every stored row of the planning and resource tables, to prove that nothing changed. */
    async everyRow(): Promise<Record<string, unknown>> {
      const out: Record<string, unknown> = {};
      for (const table of [
        'plan',
        'route',
        'stop',
        'stop_quantity',
        'risk',
        'plan_edit',
        'decision_log_entry',
        'resource_version',
      ])
        out[table] = (
          await suite.db.query(
            `SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY to_jsonb(t)::text`,
          )
        ).rows;
      return out;
    },
  };
}
