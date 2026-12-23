// P2-T3 planning tables (SDD 5.5.3 TBL-17 to TBL-24; SDD 5.5.4, 5.5.5) in a real PostgreSQL
// (venzini_test, own schema, created from the migrations). Connected as the runtime role venzini_app, as
// the API is: forecasts, plans, routes, stops, quantities, risks, edits and the decision log.
import { Client, type DatabaseError } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestSchema } from '../support/test-app';

const PLANNING_TABLES = [
  'decision_log_entry',
  'forecast',
  'plan',
  'plan_edit',
  'risk',
  'route',
  'stop',
  'stop_quantity',
];

const MANAGER_ID = '6b2adf3c-0622-4f07-9927-a04eb3a10060';
const UNKNOWN_USER_ID = '00000000-0000-4000-8000-000000000000';
const SEVEN_DAYS = JSON.stringify(
  Array.from({ length: 7 }, (_, day) => ({
    date: `2026-11-0${day + 3}`,
    litres: 4000,
    confidence: 80,
    band_low: 3500,
    band_high: 4500,
  })),
);

describe('planning tables (P2-T3, SDD 5.5)', () => {
  const schema = new TestSchema();
  let db: Client;
  let resourceVersion: string;

  /** Runs SQL and returns the PostgreSQL error it raised (fails the test if it raised none). */
  async function rejection(sql: string, params: unknown[] = []): Promise<DatabaseError> {
    try {
      await db.query(sql, params);
    } catch (error) {
      return error as DatabaseError;
    }
    throw new Error(`Expected the database to refuse: ${sql}`);
  }

  /** Runs statements in one transaction and returns the error raised at COMMIT (deferred checks). */
  async function commitRejection(statements: string[]): Promise<DatabaseError> {
    await db.query('BEGIN');
    try {
      for (const sql of statements) await db.query(sql);
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }
    return rejection('COMMIT');
  }

  /** Returns the single value of the first row. */
  async function value<T>(sql: string, params: unknown[] = []): Promise<T> {
    const { rows } = await db.query(sql, params);
    const row: Record<string, T> | undefined = rows[0];
    if (!row) throw new Error(`No row returned by: ${sql}`);
    return Object.values(row)[0] as T;
  }

  const planSql = (day: string, isCurrent: boolean, extra = { kind: 'optimal', parent: 'NULL' }) =>
    `INSERT INTO plan (delivery_day, kind, parent_plan_id, resource_version_id, data_version, model_versions,
       status, is_current, total_km, total_minutes, total_litres, created_by)
     VALUES ('${day}', '${extra.kind}', ${extra.parent}, '${resourceVersion}', 'data-1', '{"forecast": "fc-sim-1.1.0"}',
       'draft', ${isCurrent}, 184.2, 1136, 133600, '${MANAGER_ID}') RETURNING plan_id`;

  const newPlan = (day: string, isCurrent = false, extra?: { kind: string; parent: string }) =>
    value<string>(planSql(day, isCurrent, extra));

  /** A route insert; extra adds columns and their values (for example the actual times). */
  const routeSql = (
    planId: string,
    tanker: string,
    tripNo: number,
    extra?: { columns: string; values: string },
  ) =>
    `INSERT INTO route (plan_id, tanker_id, trip_no, driver_id, color, compartment_plan, est_departure,
       est_return, km, minutes, litres${extra ? `, ${extra.columns}` : ''})
     VALUES ('${planId}', '${tanker}', ${tripNo}, 'D-T1', 'route-1', '[]', '2026-11-03T04:00:00Z',
       '2026-11-03T08:56:00Z', 41.5, 296, 26400${extra ? `, ${extra.values}` : ''}) RETURNING route_id`;

  const newRoute = (planId: string, tanker = 'T-T1', tripNo = 1) =>
    value<string>(routeSql(planId, tanker, tripNo));

  const stopSql = (routeId: string, planId: string, station: string, order: number) =>
    `INSERT INTO stop (route_id, plan_id, station_id, stop_order, est_arrival, priority_rank, risk_level,
       hours_to_stockout, reason, uncertain)
     VALUES ('${routeId}', '${planId}', '${station}', ${order}, '2026-11-03T05:10:00Z', 1, 'high', 14,
       'ST-T1 is high risk.', false) RETURNING stop_id`;

  const newStop = (routeId: string, planId: string, station: string, order: number) =>
    value<string>(stopSql(routeId, planId, station, order));

  const decisionSql = (
    planId: string,
    scope: string,
    stopId: string | null,
    correlationId: string,
  ) =>
    `INSERT INTO decision_log_entry (entry_id, decided_at, user_id, scope, plan_id, stop_id, delivery_day,
       decision, original_recommendation, final_version, was_edited, input_versions, correlation_id)
     VALUES (gen_random_uuid(), now(), '${MANAGER_ID}', '${scope}', '${planId}',
       ${stopId ? `'${stopId}'` : 'NULL'}, '2026-11-03', 'approved', '{}', '{}', false,
       '{"resource_version_id": "RV-0192"}', '${correlationId}')`;

  beforeAll(async () => {
    await schema.create();
    db = new Client({ connectionString: schema.appUrl });
    await db.connect();
    // The network and platform rows the plans point at (P2-T1, P2-T2), written as venzini_app.
    await db.query(`
      INSERT INTO fuel_type (fuel_type_id, name, display_order) VALUES ('P95', 'Petrol 95', 1), ('DIESEL', 'Diesel', 2);
      INSERT INTO warehouse (warehouse_id, name, latitude, longitude, source)
        VALUES ('WH-T1', 'Test Depot', 36.88, 10.215, 'simulated');
      INSERT INTO station (station_id, name, latitude, longitude, region, window_open, window_close, source)
        VALUES ('ST-T1', 'Station One', 36.86, 10.19, 'Tunis North', '05:00', '20:00', 'simulated'),
               ('ST-T2', 'Station Two', 36.85, 10.18, 'Tunis North', '05:00', '20:00', 'simulated'),
               ('ST-T3', 'Station Three', 36.84, 10.17, 'Tunis North', '05:00', '20:00', 'simulated');
      INSERT INTO tank (station_id, fuel_type_id, capacity_l, safety_stock_l, current_level_l, level_updated_at)
        VALUES ('ST-T1', 'P95', 18000, 3000, 2571, now()), ('ST-T1', 'DIESEL', 20000, 3000, 4000, now());
      INSERT INTO driver (driver_id, full_name, home_warehouse_id) VALUES ('D-T1', 'Test Driver', 'WH-T1');
      BEGIN;
      INSERT INTO tanker (tanker_id, capacity_l, consumption_l_per_km, home_warehouse_id, source)
        VALUES ('T-T1', 20000, 0.35, 'WH-T1', 'simulated'), ('T-T2', 20000, 0.35, 'WH-T1', 'simulated');
      INSERT INTO tanker_compartment (tanker_id, position, size_l) VALUES ('T-T1', 1, 20000), ('T-T2', 1, 20000);
      COMMIT;
      INSERT INTO app_user (id, full_name, login, password_hash, role)
        VALUES ('${MANAGER_ID}', 'Sara M.', 'sara.m', 'hash', 'manager');
    `);
    resourceVersion = await value<string>(
      `INSERT INTO resource_version (delivery_day, version_no, saved_by, saved_at)
       VALUES ('2026-11-03', 1, '${MANAGER_ID}', now()) RETURNING resource_version_id`,
    );
  });

  afterAll(async () => {
    await db?.end();
    await schema.drop();
  });

  it('completes the 26 tables of SDD 5.5 with the 8 planning tables', async () => {
    const { rows } = await db.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = current_schema() AND table_name <> '_prisma_migrations' ORDER BY table_name`,
    );
    expect(rows).toHaveLength(26);
    expect(rows.map((row) => row.table_name)).toEqual(expect.arrayContaining(PLANNING_TABLES));
  });

  it('generates PL, R, S, RK and E IDs from sequences, growing past their width', async () => {
    const planId = await newPlan('2026-11-10');
    const routeId = await newRoute(planId);
    const stopId = await newStop(routeId, planId, 'ST-T1', 1);
    const riskId = await value<string>(`INSERT INTO risk (plan_id, type, severity, affected, reason)
      VALUES ('${planId}', 'RISK-02', 'medium', '{}', 'Late arrival.') RETURNING risk_id`);
    const editId =
      await value<string>(`INSERT INTO plan_edit (plan_id, user_id, kind, before, after)
      VALUES ('${planId}', '${MANAGER_ID}', 'reorder', '[]', '[]') RETURNING edit_id`);
    expect([planId, routeId, stopId, riskId, editId]).toEqual([
      expect.stringMatching(/^PL-\d{4}$/),
      expect.stringMatching(/^R-\d{2}$/),
      expect.stringMatching(/^S-\d{2}$/),
      expect.stringMatching(/^RK-\d{2}$/),
      expect.stringMatching(/^E-\d{3}$/),
    ]);
    expect(await value("SELECT format_generated_id('R-', 123, 2)")).toBe('R-123');
  });

  describe('forecast (TBL-17)', () => {
    // P5-T4: a sentence exactly below 70% (forecast_uncertain_reason_check).
    const reasonFor = (confidence: number) =>
      confidence < 70 ? `'Confidence is ${confidence}%.'` : 'NULL';
    const forecastSql = (
      id: string,
      confidence: number,
      days = SEVEN_DAYS,
      baseline = "'own', NULL",
    ) =>
      `INSERT INTO forecast (forecast_id, station_id, fuel_type_id, reference_date, model_version,
         input_version, daily_values, factors, overall_confidence, baseline, baseline_note,
         uncertain_reason)
       VALUES ('${id}', 'ST-T1', 'DIESEL', '2026-11-02', 'fc-sim-1.1.0', 'in-${id}', '${days}', '[]',
         ${confidence}, ${baseline}, ${reasonFor(confidence)}) RETURNING uncertain`;

    it('computes uncertain from the confidence (BR-27) and accepts 24-character IDs', async () => {
      expect(await value(forecastSql('FC-ST001-DIESEL-20261102', 69))).toBe(true);
      expect(await value(forecastSql('FC-ST001-DIESEL-20261102-B', 70))).toBe(false);
    });

    it('never lets anyone write the uncertain flag', async () => {
      const error = await rejection(`INSERT INTO forecast (forecast_id, station_id, fuel_type_id,
        reference_date, model_version, input_version, daily_values, factors, overall_confidence, uncertain,
        baseline) VALUES ('FC-X', 'ST-T1', 'DIESEL', '2026-11-02', 'm', 'i', '${SEVEN_DAYS}', '[]', 90, true, 'own')`);
      expect(error.code).toBe('428C9');
    });

    it('needs exactly 7 days, a confidence of 0-100 and a note for a similar-stations baseline', async () => {
      const sixDays = JSON.stringify(JSON.parse(SEVEN_DAYS).slice(0, 6));
      expect((await rejection(forecastSql('FC-6', 80, sixDays))).constraint).toBe(
        'forecast_daily_values_check',
      );
      expect((await rejection(forecastSql('FC-101', 101))).constraint).toBe(
        'forecast_confidence_check',
      );
      expect(
        (await rejection(forecastSql('FC-SIM', 60, SEVEN_DAYS, "'similar_stations', NULL")))
          .constraint,
      ).toBe('forecast_baseline_note_check');
      await db.query(
        forecastSql('FC-SIM', 60, SEVEN_DAYS, "'similar_stations', 'Too little sales history.'"),
      );
    });

    it('reuses one row for the same inputs (NFR-13) and needs an existing tank', async () => {
      const duplicate =
        await rejection(`INSERT INTO forecast (forecast_id, station_id, fuel_type_id,
        reference_date, model_version, input_version, daily_values, factors, overall_confidence, baseline)
        VALUES ('FC-DUP', 'ST-T1', 'DIESEL', '2026-11-02', 'fc-sim-1.1.0', 'in-FC-ST001-DIESEL-20261102',
        '${SEVEN_DAYS}', '[]', 80, 'own')`);
      expect(duplicate.code).toBe('23505');
      const noTank = await rejection(`INSERT INTO forecast (forecast_id, station_id, fuel_type_id,
        reference_date, model_version, input_version, daily_values, factors, overall_confidence, baseline)
        VALUES ('FC-NT', 'ST-T2', 'DIESEL', '2026-11-02', 'm', 'i', '${SEVEN_DAYS}', '[]', 80, 'own')`);
      expect(noTank.code).toBe('23503');
    });
  });

  describe('plan and route (TBL-18, TBL-19)', () => {
    it('keeps one current plan per day (DE-15)', async () => {
      await newPlan('2026-11-11', true);
      const error = await rejection(planSql('2026-11-11', true));
      expect(error.constraint).toBe('plan_one_current_per_day');
      await newPlan('2026-11-11', false);
      await newPlan('2026-11-12', true);
    });

    it('allows at most two trips per tanker per plan (BR-23)', async () => {
      const planId = await newPlan('2026-11-13');
      await newRoute(planId, 'T-T1', 1);
      await newRoute(planId, 'T-T1', 2);
      expect((await rejection(routeSql(planId, 'T-T1', 3))).constraint).toBe('route_trip_no_check');
      expect((await rejection(routeSql(planId, 'T-T1', 2))).constraint).toBe(
        'route_plan_id_tanker_id_trip_no_key',
      );
    });

    it('checks actual times, cancellation reasons and who recorded the trip', async () => {
      const planId = await newPlan('2026-11-14');
      const order = await rejection(
        routeSql(planId, 'T-T1', 1, {
          columns: 'actual_departure, actual_return',
          values: "'2026-11-03T05:00:00Z', '2026-11-03T04:00:00Z'",
        }),
      );
      expect(order.constraint).toBe('route_actual_times_check');
      const cancelled = await rejection(
        routeSql(planId, 'T-T1', 1, { columns: 'trip_status', values: "'cancelled'" }),
      );
      expect(cancelled.constraint).toBe('route_cancel_reason_check');
      await db.query(
        routeSql(planId, 'T-T1', 1, {
          columns: 'trip_status, cancel_reason',
          values: "'cancelled', 'Tanker broke down'",
        }),
      );
      const unknownUser = await rejection(
        routeSql(planId, 'T-T2', 1, {
          columns: 'trip_updated_by',
          values: `'${UNKNOWN_USER_ID}'`,
        }),
      );
      expect(unknownUser.constraint).toBe('route_trip_updated_by_fkey');
    });
  });

  describe('stop and stop_quantity (TBL-20, TBL-21)', () => {
    let planId: string;
    let routeId: string;

    beforeAll(async () => {
      planId = await newPlan('2026-11-15');
      routeId = await newRoute(planId);
      await newStop(routeId, planId, 'ST-T1', 1);
      await newStop(routeId, planId, 'ST-T2', 2);
    });

    it('allows one stop per station per plan (BR-24) and orders stops from 1', async () => {
      expect((await rejection(stopSql(routeId, planId, 'ST-T1', 3))).constraint).toBe(
        'stop_plan_id_station_id_key',
      );
      expect((await rejection(stopSql(routeId, planId, 'ST-T3', 0))).constraint).toBe(
        'stop_order_check',
      );
    });

    it('checks the stop order at commit, so two stops can swap places', async () => {
      const error = await commitRejection([stopSql(routeId, planId, 'ST-T3', 2)]);
      expect(error.constraint).toBe('stop_route_id_stop_order_key');
      await db.query('BEGIN');
      await db.query(
        `UPDATE stop SET stop_order = 2 WHERE plan_id = '${planId}' AND station_id = 'ST-T1'`,
      );
      await db.query(
        `UPDATE stop SET stop_order = 1 WHERE plan_id = '${planId}' AND station_id = 'ST-T2'`,
      );
      await db.query('COMMIT');
    });

    it('keeps a stop in the plan of its route (composite foreign key)', async () => {
      const otherPlan = await newPlan('2026-11-16');
      const error = await rejection(stopSql(routeId, otherPlan, 'ST-T3', 3));
      expect(error.constraint).toBe('stop_route_id_plan_id_fkey');
    });

    it('recommends quantities in multiples of 100 L and never below 0', async () => {
      const stopId = await value<string>(
        `SELECT stop_id FROM stop WHERE plan_id = '${planId}' AND station_id = 'ST-T1'`,
      );
      const insert = (recommended: number, final: number) =>
        `INSERT INTO stop_quantity (stop_id, fuel_type_id, recommended_l, final_l)
         VALUES ('${stopId}', 'DIESEL', ${recommended}, ${final})`;
      expect((await rejection(insert(150, 150))).constraint).toBe(
        'stop_quantity_recommended_check',
      );
      expect((await rejection(insert(100, -1))).constraint).toBe('stop_quantity_final_check');
      await db.query(insert(5000, 4750));
    });
  });

  describe('risk (TBL-22)', () => {
    it('accepts RISK-01 to RISK-07 and lets only RISK-01 block approval (BR-21)', async () => {
      const planId = await newPlan('2026-11-17');
      const insert = (type: string) =>
        `INSERT INTO risk (plan_id, type, severity, affected, reason)
         VALUES ('${planId}', '${type}', 'high', '{"stops": [], "segments": [], "routes": []}', 'Reason.')
         RETURNING blocks_approval`;
      expect(await value(insert('RISK-01'))).toBe(true);
      expect(await value(insert('RISK-07'))).toBe(false);
      expect((await rejection(insert('RISK-08'))).constraint).toBe('risk_type_check');
      const written =
        await rejection(`INSERT INTO risk (plan_id, type, severity, affected, reason, blocks_approval)
        VALUES ('${planId}', 'RISK-02', 'low', '{}', 'Reason.', true)`);
      expect(written.code).toBe('428C9');
    });
  });

  describe('decision_log_entry (TBL-24)', () => {
    let planId: string;

    beforeAll(async () => {
      planId = await newPlan('2026-11-18');
    });

    it('names the stop of an action decision, not of a plan decision', async () => {
      expect((await rejection(decisionSql(planId, 'action', null, 'c-1'))).constraint).toBe(
        'decision_log_entry_stop_check',
      );
      await db.query(decisionSql(planId, 'action', 'S-07', 'c-2'));
      await db.query(decisionSql(planId, 'plan', null, 'c-3'));
    });

    it('accepts the API’s correlation IDs (UUIDs and safe client IDs) and nothing else (P2-T3 deviation)', async () => {
      await db.query(decisionSql(planId, 'plan', null, 'c82e4056-09ee-4353-a3f3-f801ccb3c6ed'));
      await db.query(decisionSql(planId, 'plan', null, 'mido-docker-dev-3'));
      const unsafe = await rejection(decisionSql(planId, 'plan', null, 'bad id!'));
      expect(unsafe.constraint).toBe('decision_log_entry_correlation_id_check');
    });

    it('has no default entry ID: the service creates it', async () => {
      const error =
        await rejection(`INSERT INTO decision_log_entry (decided_at, user_id, scope, plan_id,
        delivery_day, decision, original_recommendation, final_version, was_edited, input_versions,
        correlation_id) VALUES (now(), '${MANAGER_ID}', 'plan', '${planId}', '2026-11-03', 'approved', '{}',
        '{}', false, '{}', 'c-4')`);
      expect(error.code).toBe('23502');
    });
  });

  describe('deleting plans (SDD 5.5.1, 5.5.5)', () => {
    it('purges a draft plan with its routes, stops, quantities and risks in one delete', async () => {
      const planId = await newPlan('2026-11-20');
      const routeId = await newRoute(planId);
      const stopId = await newStop(routeId, planId, 'ST-T1', 1);
      await db.query(`INSERT INTO stop_quantity (stop_id, fuel_type_id, recommended_l, final_l)
        VALUES ('${stopId}', 'P95', 4000, 4000)`);
      await db.query(`INSERT INTO risk (plan_id, type, severity, affected, reason)
        VALUES ('${planId}', 'RISK-03', 'low', '{}', 'Reason.')`);
      await db.query(`DELETE FROM plan WHERE plan_id = '${planId}'`);
      const left = await value<number>(
        `SELECT (SELECT count(*) FROM route WHERE plan_id = $1) + (SELECT count(*) FROM stop WHERE plan_id = $1)
          + (SELECT count(*) FROM stop_quantity WHERE stop_id = $2) + (SELECT count(*) FROM risk WHERE plan_id = $1)`,
        [planId, stopId],
      );
      expect(Number(left)).toBe(0);
    });

    it('never deletes a plan that has decisions, edits or child plans (RESTRICT)', async () => {
      const decided = await newPlan('2026-11-21');
      await db.query(decisionSql(decided, 'plan', null, 'c-5'));
      expect((await rejection(`DELETE FROM plan WHERE plan_id = '${decided}'`)).constraint).toBe(
        'decision_log_entry_plan_id_fkey',
      );
      const edited = await newPlan('2026-11-22');
      await db.query(`INSERT INTO plan_edit (plan_id, user_id, kind, before, after)
        VALUES ('${edited}', '${MANAGER_ID}', 'quantity', '[]', '[]')`);
      expect((await rejection(`DELETE FROM plan WHERE plan_id = '${edited}'`)).constraint).toBe(
        'plan_edit_plan_id_fkey',
      );
      const parent = await newPlan('2026-11-23');
      await newPlan('2026-11-23', false, { kind: 'edited', parent: `'${parent}'` });
      expect((await rejection(`DELETE FROM plan WHERE plan_id = '${parent}'`)).constraint).toBe(
        'plan_parent_plan_id_fkey',
      );
    });
  });
});
