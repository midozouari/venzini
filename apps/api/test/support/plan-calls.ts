// The plan calls of the API tests (P6-T5, P7): requests as a role, and the SQL that prepares a day.
import {
  CSRF_HEADER,
  CSRF_VALUE,
  type EditRequest,
  type PlanDecisionRequest,
  PlanDecisionResponse,
  PlanView,
  StopDecisionResponse,
} from '@venzini/contracts';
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

  /** API-07 as the dispatcher, with any rows. */
  const putResources = async (day: string, body: object) =>
    suite
      .http()
      .put(`/api/v1/resources/${day}`)
      .set(CSRF_HEADER, CSRF_VALUE)
      .set('Cookie', await suite.loginAs('dispatcher'))
      .send({ tankers: [], drivers: [], stock: [], ...body });

  /** The same; must succeed. */
  const saveResources = async (day: string, body: object): Promise<void> => {
    const res = await putResources(day, body);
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

  /** API-15 (with a stop ID) or API-16, with any body. */
  const postDecision = async (
    planId: string,
    stopId: string | null,
    body: object,
    as: As = 'manager',
  ) =>
    suite
      .http()
      .post(`/api/v1/plans/${planId}/${stopId === null ? '' : `stops/${stopId}/`}decision`)
      .set(CSRF_HEADER, CSRF_VALUE)
      .set('Cookie', await cookieOf(as))
      .send(body);

  const byId = async (planId: string) => PlanView.parse((await get(`/${planId}`)).body);

  /** The stations `planOf` made inactive, until the next plan starts. */
  const putAside: string[] = [];

  /**
   * In SQL: the day has no current plan and its resources can change again, whatever was decided. Only a test can do
   * this: the owner switches the triggers off for this one transaction. The decision log is not touched.
   */
  const reopen = async (day: string): Promise<void> => {
    await suite.db.query(`UPDATE station SET status = 'active' WHERE station_id = ANY($1)`, [
      putAside.splice(0),
    ]);
    await suite.db.query('BEGIN');
    await suite.db.query('SET LOCAL session_replication_role = replica');
    await suite.db.query('UPDATE plan SET is_current = false WHERE delivery_day = $1', [day]);
    await suite.db.query('UPDATE resource_version SET locked = false WHERE delivery_day = $1', [
      day,
    ]);
    await suite.db.query('COMMIT');
  };

  /** Every stored row of the planning and resource tables, to prove that nothing changed. */
  const everyRow = async (): Promise<Record<string, unknown>> => {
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
      'tanker_availability',
      'driver_availability',
      'warehouse_stock',
    ])
      out[table] = (
        await suite.db.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY to_jsonb(t)::text`)
      ).rows;
    return out;
  };

  /**
   * FR-71, over the whole database: the decided stops without a log entry of the same decision, moment, tanker,
   * arrival and litres. A kept approval has a new stop ID in each new plan, so the station is compared.
   */
  const decidedWithoutEntry = async (): Promise<string[]> => {
    const { rows } = await suite.db.query<{ stop_id: string }>(
      `SELECT s.stop_id FROM stop s JOIN plan p USING (plan_id) JOIN route r USING (route_id)
        WHERE s.decision_status <> 'pending' AND NOT EXISTS (
          SELECT 1 FROM decision_log_entry e
           WHERE e.scope = 'action' AND e.station_id = s.station_id
             AND e.delivery_day = p.delivery_day AND e.decided_at = s.decided_at
             AND e.decision::text = s.decision_status::text
             AND e.final_version->>'tanker_id' = r.tanker_id
             AND (e.final_version->>'est_arrival')::timestamptz = s.est_arrival
             AND (SELECT sum((q->>'litres')::int)
                    FROM jsonb_array_elements(e.final_version->'quantities') q)
               = (SELECT sum(final_l) FROM stop_quantity WHERE stop_id = s.stop_id))
        ORDER BY s.stop_id`,
    );
    return rows.map((r) => r.stop_id);
  };

  /** API-15 or API-16 as the manager, by default on the first delivery and the version of the plan. */
  const send = (
    v: PlanView,
    decision: 'approve' | 'reject' | 'approve_all' | 'reject_all',
    stopId = v.routes[0]?.stops[0]?.stop_id ?? 'S-none',
    expected_version = v.plan.version,
  ) =>
    postDecision(v.plan.plan_id, decision.endsWith('_all') ? null : stopId, {
      decision,
      expected_version,
    });

  /** The request is refused and no table changed. */
  const refused = async (
    request: () => Promise<{ status: number; body: { error?: { code: string; message: string } } }>,
    status: number,
    code: string,
    message?: string,
  ): Promise<void> => {
    const rows = await everyRow();
    const res = await request();
    expect([res.status, res.body.error?.code]).toEqual([status, code]);
    if (message) expect(res.body.error!.message).toBe(message);
    expect(await everyRow()).toEqual(rows);
  };

  /** BR-30: is the latest version of the day's resources locked? */
  const dayLocked = async (day = DAY): Promise<boolean> =>
    (
      await suite.db.query<{ locked: boolean }>(
        'SELECT locked FROM resource_version WHERE delivery_day = $1 ORDER BY version_no DESC LIMIT 1',
        [day],
      )
    ).rows[0]!.locked;

  return {
    post,
    get,
    byId,
    postEdit,
    postDecision,
    putResources,
    saveResources,
    everyRow,
    decidedWithoutEntry,
    send,
    refused,
    dayLocked,

    /** API-15 on the delivery of a station; must succeed. The answer, and the current plan after it. */
    async decide15(
      plan: PlanView,
      station: string,
      decision: 'approve' | 'reject',
      note?: string,
    ): Promise<{ answer: StopDecisionResponse; view: PlanView }> {
      const stop = plan.routes.flatMap((r) => r.stops).find((s) => s.station_id === station)!;
      const { plan_id, version: expected_version } = plan.plan;
      const res = await postDecision(plan_id, stop.stop_id, { decision, expected_version, note });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const answer = StopDecisionResponse.parse(res.body);
      return { answer, view: await byId(answer.plan.plan_id) };
    },

    /** API-16; must succeed. */
    async decide16(
      plan: PlanView,
      decision: PlanDecisionRequest['decision'],
    ): Promise<{ answer: PlanDecisionResponse; view: PlanView }> {
      const { plan_id, version: expected_version } = plan.plan;
      const res = await postDecision(plan_id, null, { decision, expected_version });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return { answer: PlanDecisionResponse.parse(res.body), view: await byId(plan_id) };
    },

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

    /** Approves deliveries in SQL, where a test only needs approvals to start from (no log entry, same version). */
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
     * The plan with two deliveries only, of one fuel each and on two tankers: SQL marks every other station as
     * rejected, and a quantity edit (with the litres the first one already has) makes the engine plan the two
     * that are left.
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

    /** A new plan whatever was decided on the one before. */
    async startAgain(day = DAY): Promise<PlanView> {
      await reopen(day);
      const res = await post(day);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return PlanView.parse(res.body);
    },

    /** While `work` runs, the sales of this day are known, so the forecasts start the day after (SQL). */
    async withSalesOf(day: string, work: () => Promise<void>): Promise<void> {
      await suite.db.query(
        `INSERT INTO sales_history
         SELECT (jsonb_populate_record(s, jsonb_build_object('sale_date', $1::text))).*
           FROM sales_history s ORDER BY sale_date DESC LIMIT 1`,
        [day],
      );
      try {
        await work();
      } finally {
        await suite.db.query('DELETE FROM sales_history WHERE sale_date = $1', [day]);
      }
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

    /** Decides the day's current plan in SQL, for the tests of other endpoints. */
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

    /** A plan of exactly these stations: the others are inactive (SQL) until the next startAgain or planOf. */
    async planOf(stations: readonly string[], day = DAY): Promise<PlanView> {
      await reopen(day);
      const { rows } = await suite.db.query<{ id: string }>(
        `UPDATE station SET status = 'inactive'
          WHERE status = 'active' AND NOT station_id = ANY($1) RETURNING station_id AS id`,
        [stations],
      );
      putAside.push(...rows.map((r) => r.id));
      const res = await post(day);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const view = PlanView.parse(res.body);
      const served = view.routes.flatMap((r) => r.stops.map((s) => s.station_id));
      expect(new Set(served)).toEqual(new Set(stations));
      return view;
    },
  };
}
