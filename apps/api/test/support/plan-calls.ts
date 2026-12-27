// The plan calls of the API tests (P6-T5, P7): requests as a role, and the SQL that prepares a day.
import { CSRF_HEADER, CSRF_VALUE, PlanView, type EditRequest } from '@venzini/contracts';
import { expect } from 'vitest';
import type { ApiSuite, Role } from './api-suite';
import { DEMO_PASSWORD } from './route-cases';

/** A request without its version, for each kind of the union. */
type EditOf<T> = T extends unknown ? Omit<T, 'expected_version'> : never;

export const DAY = '2026-11-03';

/** A role of the demo accounts, or the session cookie of another user (secondManager). */
type As = Role | { cookie: string };

/** The calls alone, for a suite whose plans run in the real worker thread. */
export function planCalls(suite: Pick<ApiSuite, 'http' | 'loginAs' | 'db'>) {
  const cookieOf = (as: As) => (typeof as === 'string' ? suite.loginAs(as) : as.cookie);

  const post = async (day: string, as: As = 'manager') =>
    suite
      .http()
      .post('/api/v1/plans')
      .set(CSRF_HEADER, CSRF_VALUE)
      .set('Cookie', await cookieOf(as))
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

  /** API-13 with any body. */
  const postEdit = async (planId: string, body: object, as: As = 'manager') =>
    suite
      .http()
      .post(`/api/v1/plans/${planId}/edits`)
      .set(CSRF_HEADER, CSRF_VALUE)
      .set('Cookie', await cookieOf(as))
      .send(body);

  /** An edit of the plan on screen that must succeed. */
  const edit = async (plan: PlanView, body: EditOf<EditRequest>): Promise<PlanView> => {
    const { plan_id, version } = plan.plan;
    const res = await postEdit(plan_id, { ...body, expected_version: version });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return PlanView.parse(res.body);
  };

  return {
    post,
    get,
    postEdit,
    saveResources,

    /** Another manager, copied from the demo one, logged in. */
    async anotherManager(login: string): Promise<{ cookie: string; id: string }> {
      const { rows } = await suite.db.query<{ id: string }>(
        `INSERT INTO app_user
         SELECT (jsonb_populate_record(u, jsonb_build_object('id', gen_random_uuid(), 'login', $1::text))).*
           FROM app_user u WHERE login = 'sara.m'
         RETURNING id`,
        [login],
      );
      const res = await suite
        .http()
        .post('/api/v1/auth/login')
        .set(CSRF_HEADER, CSRF_VALUE)
        .send({ login, password: DEMO_PASSWORD });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const cookie = (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
      return { cookie, id: rows[0]!.id };
    },

    edit,

    /** Approves deliveries in SQL, as API-15 will (P7 Build 4). */
    async approve(planId: string, stations: readonly string[]): Promise<void> {
      await suite.db.query(
        `UPDATE stop SET decision_status = 'approved', decided_at = '2026-11-02T06:30:00Z'
          WHERE plan_id = $1 AND station_id = ANY($2)`,
        [planId, stations],
      );
      await suite.db.query(`UPDATE plan SET status = 'partly_decided' WHERE plan_id = $1`, [
        planId,
      ]);
    },

    /**
     * The plan with two deliveries only, of one fuel each and on two tankers: SQL marks every other station as rejected, and a quantity edit
     * (with the litres the first one already has) makes the engine plan the two that are left.
     */
    async onlyTwoStations(plan: PlanView): Promise<PlanView> {
      const stops = plan.routes.flatMap((r) => r.stops);
      const [first, second] = plan.routes.flatMap(
        (r) => r.stops.find((s) => s.quantities.length === 1) ?? [],
      );
      const { fuel_type_id, final_l } = first!.quantities[0]!;
      const keep = [first!.station_id, second!.station_id];
      const all = new Set([...stops, ...plan.unserved].map((s) => s.station_id));
      const rejected = [...all]
        .filter((id) => !keep.includes(id))
        .map((station_id) => ({
          station_id,
          risk_level: 'low',
          hours_to_stockout: null,
          fuel_type_ids: [fuel_type_id],
        }));
      await suite.db.query('UPDATE plan SET constraints = $2 WHERE plan_id = $1', [
        plan.plan.plan_id,
        JSON.stringify({ fixed: [], rejected }),
      ]);
      const next = await edit(plan, {
        kind: 'quantity',
        stop_id: first!.stop_id,
        fuel_type_id,
        litres: final_l,
      });
      const left = next.routes.flatMap((r) => r.stops.map((s) => s.station_id));
      expect(new Set(left)).toEqual(new Set(keep));
      return next;
    },

    /** Generates a plan that must succeed. */
    async generate(day = DAY): Promise<PlanView> {
      const res = await post(day);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return PlanView.parse(res.body);
    },

    /** A new plan whatever was decided on the one before: in SQL, the day has no current plan first. */
    async startAgain(day = DAY): Promise<PlanView> {
      await suite.db.query('UPDATE plan SET is_current = false WHERE delivery_day = $1', [day]);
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
