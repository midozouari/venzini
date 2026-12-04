// P2-T4 decision log protection (SDD 5.5.4, 5.5.5, ADR-08; NFR-14, BR-13) and decided plans read-only
// (SRS DE-15) in a real PostgreSQL (venzini_test, own schema, created from all migrations). The runtime
// role venzini_app and the owner venzini_owner are both tested: the rights stop the first, the triggers
// stop everyone. These checks run on every migration, so a later migration that gives the rights back,
// recreates the table or disables a trigger fails here.
import { Client, type DatabaseError } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestSchema } from '../support/test-app';

const MANAGER_ID = '6b2adf3c-0622-4f07-9927-a04eb3a10060';
const DISPATCHER_ID = '5bcadd06-e665-45ec-98b7-475c245cb533';
/** A second manager whose only trace is a decision log entry. */
const SECOND_MANAGER_ID = 'e2fa1c9a-f4a0-48dc-8d72-177e4d7d87e6';

describe('decision log protection and decided plans (P2-T4)', () => {
  const schema = new TestSchema();
  let app: Client;
  let owner: Client;
  let resourceVersion: string;

  /** Runs SQL on a connection and returns the PostgreSQL error it raised (fails if none). */
  async function rejection(db: Client, sql: string): Promise<DatabaseError> {
    try {
      await db.query(sql);
    } catch (error) {
      return error as DatabaseError;
    }
    throw new Error(`Expected the database to refuse: ${sql}`);
  }

  /** Returns the single value of the first row. */
  async function value<T>(db: Client, sql: string): Promise<T> {
    const { rows } = await db.query(sql);
    const row: Record<string, T> | undefined = rows[0];
    if (!row) throw new Error(`No row returned by: ${sql}`);
    return Object.values(row)[0] as T;
  }

  /** A draft plan with one route, one stop and one quantity, written as venzini_app. */
  async function draftPlan(day: string): Promise<{ plan: string; route: string; stop: string }> {
    const plan = await value<string>(
      app,
      `INSERT INTO plan (delivery_day, kind, resource_version_id, data_version, model_versions, status,
         is_current, total_km, total_minutes, total_litres, created_by)
       VALUES ('${day}', 'optimal', '${resourceVersion}', 'data-1', '{}', 'draft', false, 41.5, 296, 4000,
         '${MANAGER_ID}') RETURNING plan_id`,
    );
    const route = await value<string>(
      app,
      `INSERT INTO route (plan_id, tanker_id, driver_id, color, compartment_plan, est_departure,
         est_return, km, minutes, litres)
       VALUES ('${plan}', 'T-T1', 'D-T1', 'route-1', '[]', '2026-11-03T04:00:00Z', '2026-11-03T08:56:00Z',
         41.5, 296, 4000) RETURNING route_id`,
    );
    const stop = await value<string>(
      app,
      `INSERT INTO stop (route_id, plan_id, station_id, stop_order, est_arrival, priority_rank, risk_level,
         reason, uncertain)
       VALUES ('${route}', '${plan}', 'ST-T1', 1, '2026-11-03T05:10:00Z', 1, 'high', 'High risk.', false)
       RETURNING stop_id`,
    );
    await app.query(`INSERT INTO stop_quantity (stop_id, fuel_type_id, recommended_l, final_l)
      VALUES ('${stop}', 'P95', 4000, 4000)`);
    return { plan, route, stop };
  }

  const logEntrySql = (planId: string, correlationId: string, userId = MANAGER_ID) =>
    `INSERT INTO decision_log_entry (entry_id, decided_at, user_id, scope, plan_id, delivery_day, decision,
       original_recommendation, final_version, was_edited, input_versions, correlation_id)
     VALUES (gen_random_uuid(), now(), '${userId}', 'plan', '${planId}', '2026-11-01', 'approved',
       '{"plan_id": "${planId}"}', '{"plan_id": "${planId}"}', false, '{}', '${correlationId}')`;

  beforeAll(async () => {
    await schema.create();
    app = new Client({ connectionString: schema.appUrl });
    owner = new Client({ connectionString: schema.ownerUrl });
    await app.connect();
    await owner.connect();
    await app.query(`
      INSERT INTO fuel_type (fuel_type_id, name, display_order) VALUES ('P95', 'Petrol 95', 1);
      INSERT INTO warehouse (warehouse_id, name, latitude, longitude, source)
        VALUES ('WH-T1', 'Test Depot', 36.88, 10.215, 'simulated');
      INSERT INTO station (station_id, name, latitude, longitude, region, window_open, window_close, source)
        VALUES ('ST-T1', 'Station One', 36.86, 10.19, 'Tunis North', '05:00', '20:00', 'simulated');
      INSERT INTO driver (driver_id, full_name, home_warehouse_id) VALUES ('D-T1', 'Test Driver', 'WH-T1');
      BEGIN;
      INSERT INTO tanker (tanker_id, capacity_l, consumption_l_per_km, home_warehouse_id, source)
        VALUES ('T-T1', 20000, 0.35, 'WH-T1', 'simulated');
      INSERT INTO tanker_compartment (tanker_id, position, size_l) VALUES ('T-T1', 1, 20000);
      COMMIT;
      INSERT INTO app_user (id, full_name, login, password_hash, role)
        VALUES ('${MANAGER_ID}', 'Sara M.', 'sara.m', 'hash', 'manager'),
               ('${DISPATCHER_ID}', 'Karim B.', 'karim.b', 'hash', 'dispatcher'),
               ('${SECOND_MANAGER_ID}', 'Youssef T.', 'youssef.t', 'hash', 'manager');
    `);
    resourceVersion = await value<string>(
      app,
      `INSERT INTO resource_version (delivery_day, version_no, saved_by, saved_at)
       VALUES ('2026-11-01', 1, '${DISPATCHER_ID}', now()) RETURNING resource_version_id`,
    );
  });

  afterAll(async () => {
    await app?.end();
    await owner?.end();
    await schema.drop();
  });

  describe('TC-SEC-07 decision log: two layers (ADR-08)', () => {
    let planId: string;

    beforeAll(async () => {
      planId = (await draftPlan('2026-11-01')).plan;
      await app.query(logEntrySql(planId, 'c-1'));
      await app.query(logEntrySql(planId, 'c-0', SECOND_MANAGER_ID));
    });

    it('lets venzini_app add and read entries', async () => {
      await app.query(logEntrySql(planId, 'c-2'));
      const count = await value<string>(app, 'SELECT count(*) FROM decision_log_entry');
      expect(Number(count)).toBe(3);
    });

    it('still lets the owner add and read entries (the triggers stop only changes)', async () => {
      await owner.query(logEntrySql(planId, 'c-owner'));
      const count = await value<string>(
        owner,
        "SELECT count(*) FROM decision_log_entry WHERE correlation_id = 'c-owner'",
      );
      expect(Number(count)).toBe(1);
    });

    it('gives venzini_app no right to change, delete or empty the log, not even per column', async () => {
      const { rows } = await owner.query(`SELECT
          has_table_privilege('venzini_app', 'decision_log_entry', 'SELECT') AS can_select,
          has_table_privilege('venzini_app', 'decision_log_entry', 'INSERT') AS can_insert,
          has_table_privilege('venzini_app', 'decision_log_entry', 'UPDATE') AS can_update,
          has_any_column_privilege('venzini_app', 'decision_log_entry', 'UPDATE') AS can_update_a_column,
          has_table_privilege('venzini_app', 'decision_log_entry', 'DELETE') AS can_delete,
          has_table_privilege('venzini_app', 'decision_log_entry', 'TRUNCATE') AS can_truncate`);
      expect(rows[0]).toEqual({
        can_select: true,
        can_insert: true,
        can_update: false,
        can_update_a_column: false,
        can_delete: false,
        can_truncate: false,
      });
    });

    it('refuses UPDATE, DELETE and TRUNCATE from venzini_app (no right)', async () => {
      for (const sql of [
        "UPDATE decision_log_entry SET note = 'changed'",
        'DELETE FROM decision_log_entry',
        'TRUNCATE decision_log_entry',
      ]) {
        expect((await rejection(app, sql)).code).toBe('42501');
      }
    });

    it('refuses UPDATE, DELETE and TRUNCATE from the owner too (trigger)', async () => {
      for (const sql of [
        "UPDATE decision_log_entry SET note = 'changed'",
        'DELETE FROM decision_log_entry',
        'TRUNCATE decision_log_entry',
        'TRUNCATE plan CASCADE',
      ]) {
        const error = await rejection(owner, sql);
        expect(error.code).toBe('23001');
        expect(error.constraint).toBe('decision_log_append_only');
      }
      const notes = await value<string>(
        owner,
        'SELECT count(*) FROM decision_log_entry WHERE note IS NULL',
      );
      expect(Number(notes)).toBe(4);
    });

    it('keeps both triggers in place and enabled', async () => {
      const { rows } = await owner.query<{ tgname: string; tgenabled: string }>(
        `SELECT tgname, tgenabled FROM pg_trigger
         WHERE tgrelid = 'decision_log_entry'::regclass AND NOT tgisinternal ORDER BY tgname`,
      );
      expect(rows).toEqual([
        { tgname: 'decision_log_entry_no_truncate', tgenabled: 'O' },
        { tgname: 'decision_log_entry_no_update_delete', tgenabled: 'O' },
      ]);
    });

    it('never deletes or renames a plan or user that has entries', async () => {
      expect(
        (await rejection(owner, `DELETE FROM plan WHERE plan_id = '${planId}'`)).constraint,
      ).toBe('decision_log_entry_plan_id_fkey');
      expect(
        (await rejection(owner, `UPDATE plan SET plan_id = 'PL-9999' WHERE plan_id = '${planId}'`))
          .constraint,
      ).toBe('decision_log_entry_plan_id_fkey');
      expect(
        (await rejection(owner, `DELETE FROM app_user WHERE id = '${SECOND_MANAGER_ID}'`))
          .constraint,
      ).toBe('decision_log_entry_user_id_fkey');
      expect(
        (
          await rejection(
            owner,
            `UPDATE app_user SET id = gen_random_uuid() WHERE id = '${SECOND_MANAGER_ID}'`,
          )
        ).constraint,
      ).toBe('decision_log_entry_user_id_fkey');
    });

    it('still purges draft plans without entries', async () => {
      const { plan } = await draftPlan('2026-11-01');
      await app.query(`DELETE FROM plan WHERE plan_id = '${plan}'`);
      expect(await value<string>(app, `SELECT count(*) FROM route WHERE plan_id = '${plan}'`)).toBe(
        '0',
      );
    });
  });

  describe('decided plans are read-only (SRS DE-15)', () => {
    let decided: { plan: string; route: string; stop: string };

    beforeAll(async () => {
      decided = await draftPlan('2026-11-01');
      // DecisionService order (Phase 7): decide the stops first, then switch the plan to decided.
      await app.query('BEGIN');
      await app.query(`UPDATE stop SET decision_status = 'approved', decided_at = now()
        WHERE plan_id = '${decided.plan}'`);
      await app.query(`UPDATE plan SET status = 'decided' WHERE plan_id = '${decided.plan}'`);
      await app.query('COMMIT');
    });

    it('refuses deciding a stop after the plan was switched to decided', async () => {
      const error = await rejection(
        app,
        `UPDATE stop SET decision_status = 'rejected' WHERE stop_id = '${decided.stop}'`,
      );
      expect(error.constraint).toBe('plan_decided_read_only');
    });

    const refusals: [string, () => string][] = [
      [
        'changing the plan',
        () => `UPDATE plan SET is_current = true WHERE plan_id = '${decided.plan}'`,
      ],
      [
        'reopening the plan',
        () => `UPDATE plan SET status = 'edited' WHERE plan_id = '${decided.plan}'`,
      ],
      ['deleting the plan', () => `DELETE FROM plan WHERE plan_id = '${decided.plan}'`],
      [
        'adding a route',
        () => `INSERT INTO route (plan_id, tanker_id, trip_no, driver_id, color, compartment_plan,
          est_departure, est_return, km, minutes, litres)
          VALUES ('${decided.plan}', 'T-T1', 2, 'D-T1', 'route-2', '[]', '2026-11-03T10:00:00Z',
          '2026-11-03T12:00:00Z', 10, 60, 1000)`,
      ],
      [
        'changing a planned route column',
        () => `UPDATE route SET km = 50 WHERE route_id = '${decided.route}'`,
      ],
      [
        'changing a trip column together with a planned one',
        () =>
          `UPDATE route SET actual_departure = '2026-11-03T04:10:00Z', driver_id = 'D-T1', color = 'route-3'
           WHERE route_id = '${decided.route}'`,
      ],
      ['deleting a route', () => `DELETE FROM route WHERE route_id = '${decided.route}'`],
      ['changing a stop', () => `UPDATE stop SET stop_order = 2 WHERE stop_id = '${decided.stop}'`],
      ['deleting a stop', () => `DELETE FROM stop WHERE stop_id = '${decided.stop}'`],
      [
        'changing a quantity',
        () => `UPDATE stop_quantity SET final_l = 3000 WHERE stop_id = '${decided.stop}'`,
      ],
      [
        'adding a quantity',
        () => `INSERT INTO stop_quantity (stop_id, fuel_type_id, recommended_l, final_l)
          VALUES ('${decided.stop}', 'P95', 100, 100) ON CONFLICT DO NOTHING`,
      ],
      [
        'adding a risk',
        () => `INSERT INTO risk (plan_id, type, severity, affected, reason)
          VALUES ('${decided.plan}', 'RISK-02', 'low', '{}', 'Reason.')`,
      ],
      [
        'adding a plan edit',
        () => `INSERT INTO plan_edit (plan_id, user_id, kind, before, after)
          VALUES ('${decided.plan}', '${MANAGER_ID}', 'reorder', '[]', '[]')`,
      ],
    ];

    it.each(refusals)('refuses %s, for the owner too', async (_name, sql) => {
      for (const db of [app, owner]) {
        const error = await rejection(db, sql());
        expect(error.code).toBe('23001');
        expect(error.constraint).toBe('plan_decided_read_only');
      }
    });

    it('lets the dispatcher record trip times, the gap and the status (FR-79, FR-84)', async () => {
      await app.query(`UPDATE route SET actual_departure = '2026-11-03T04:10:00Z',
          actual_return = '2026-11-03T09:40:00Z', time_gap_min = 34, trip_status = 'returned',
          trip_updated_by = '${DISPATCHER_ID}', trip_updated_at = now(), updated_at = now()
        WHERE route_id = '${decided.route}'`);
      const status = await value<string>(
        app,
        `SELECT trip_status FROM route WHERE route_id = '${decided.route}'`,
      );
      expect(status).toBe('returned');
    });

    it('lets the owner record the same trip columns too', async () => {
      await owner.query(`UPDATE route SET time_gap_min = 35, trip_updated_at = now()
        WHERE route_id = '${decided.route}'`);
      const gap = await value<number>(
        owner,
        `SELECT time_gap_min FROM route WHERE route_id = '${decided.route}'`,
      );
      expect(gap).toBe(35);
    });

    it('lets a cancelled trip carry its reason (SM-03)', async () => {
      const other = await draftPlan('2026-11-02');
      await app.query(`UPDATE plan SET status = 'decided' WHERE plan_id = '${other.plan}'`);
      await app.query(`UPDATE route SET trip_status = 'cancelled', cancel_reason = 'Tanker breakdown',
        trip_updated_by = '${DISPATCHER_ID}', trip_updated_at = now() WHERE route_id = '${other.route}'`);
      const reason = await value<string>(
        app,
        `SELECT trip_status || ': ' || cancel_reason FROM route WHERE route_id = '${other.route}'`,
      );
      expect(reason).toBe('cancelled: Tanker breakdown');
    });

    it('leaves plans that are not decided writable', async () => {
      const draft = await draftPlan('2026-11-03');
      await app.query(`UPDATE route SET km = 50 WHERE route_id = '${draft.route}'`);
      await app.query(`UPDATE stop_quantity SET final_l = 3000 WHERE stop_id = '${draft.stop}'`);
      await app.query(`UPDATE plan SET status = 'partly_decided' WHERE plan_id = '${draft.plan}'`);
      const stored = await value<string>(
        app,
        `SELECT r.km::text || ' ' || q.final_l::text || ' ' || p.status::text
           FROM plan p JOIN route r USING (plan_id), stop_quantity q
          WHERE p.plan_id = '${draft.plan}' AND r.route_id = '${draft.route}' AND q.stop_id = '${draft.stop}'`,
      );
      expect(stored).toMatch(/^50(\.0+)? 3000 partly_decided$/);
    });
  });
});
