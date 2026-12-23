// P2-T8 Boundary Value Analysis of the CHECK constraints (SDD 5.5.4, migrations P2-T1 to P2-T3) in a real
// PostgreSQL (venzini_test, own schema, created from the migrations), connected as venzini_app. Each
// constraint is tried at its boundaries: min − 1 / min / max / max + 1 where it has them. A value on the
// invalid side must be refused with SQLSTATE 23514 (check_violation) and the constraint's name; a value
// on the valid side must be accepted. Every probe runs in its own transaction that is rolled back, so the
// probes never depend on each other. Test names start with "BVA:" (counted in the CI summary).
import { Client, type DatabaseError } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestSchema } from '../support/test-app';

const MANAGER_ID = '6b2adf3c-0622-4f07-9927-a04eb3a10060';
const CHECK_VIOLATION = '23514';
/** varchar(n) too long: the column type refuses the value before any CHECK runs. */
const STRING_TOO_LONG = '22001';

/** One boundary probe: the SQL, and the constraint that must refuse it (undefined: it must pass). */
interface Probe {
  name: string;
  sql: string;
  refusedBy?: string;
  code?: string;
}

const accepted = (name: string, sql: string): Probe => ({ name: `BVA: ${name} is accepted`, sql });
const rejected = (name: string, sql: string, refusedBy: string, code = CHECK_VIOLATION): Probe => ({
  name: `BVA: ${name} is rejected`,
  sql,
  refusedBy,
  code,
});

const days = (n: number) =>
  JSON.stringify(
    Array.from({ length: n }, (_, d) => ({
      date: `2026-11-0${(d % 9) + 1}`,
      litres: 4000,
      confidence: 80,
      band_low: 3500,
      band_high: 4500,
    })),
  );

// ---- SQL builders (the fixture rows are inserted in beforeAll) ----

const tank = (capacity: number, safety: number, level: number) =>
  `INSERT INTO tank (station_id, fuel_type_id, capacity_l, safety_stock_l, current_level_l, level_updated_at)
   VALUES ('ST-T1', 'DIESEL', ${capacity}, ${safety}, ${level}, now())`;

const tanker = (capacity: number, consumption: string) =>
  `INSERT INTO tanker (tanker_id, capacity_l, consumption_l_per_km, home_warehouse_id, source)
   VALUES ('T-B1', ${capacity}, ${consumption}, 'WH-T1', 'simulated')`;

/** A new tanker with one compartment (the capacity = sum check is deferred to COMMIT, never reached). */
const compartment = (position: number, size: number) =>
  `INSERT INTO tanker (tanker_id, capacity_l, consumption_l_per_km, home_warehouse_id, source)
     VALUES ('T-B2', 20000, 0.35, 'WH-T1', 'simulated');
   INSERT INTO tanker_compartment (tanker_id, position, size_l) VALUES ('T-B2', ${position}, ${size})`;

const station = (lat: string, lon: string, open = '05:00', close = '20:00') =>
  `INSERT INTO station (station_id, name, latitude, longitude, region, window_open, window_close, source)
   VALUES ('ST-B1', 'Boundary Station', ${lat}, ${lon}, 'Tunis North', '${open}', '${close}', 'simulated')`;

const warehouse = (lat: string, lon: string) =>
  `INSERT INTO warehouse (warehouse_id, name, latitude, longitude, source)
   VALUES ('WH-B1', 'Boundary Depot', ${lat}, ${lon}, 'simulated')`;

const sales = (litres: number) =>
  `INSERT INTO sales_history (station_id, fuel_type_id, sale_date, litres_sold, source)
   VALUES ('ST-T1', 'P95', '2026-11-02', ${litres}, 'simulated')`;

const distance = (km: string, minutes: number) =>
  `INSERT INTO distance_entry (from_point_id, to_point_id, km, minutes, source)
   VALUES ('WH-T1', 'ST-T1', ${km}, ${minutes}, 'simulated')`;

const login = (length: number) =>
  `INSERT INTO app_user (full_name, login, password_hash, role)
   VALUES ('Boundary User', '${'b'.repeat(length)}', 'hash', 'dispatcher')`;

const resourceVersion = (versionNo: number) =>
  `INSERT INTO resource_version (delivery_day, version_no, saved_by, saved_at)
   VALUES ('2026-11-20', ${versionNo}, '${MANAGER_ID}', now())`;

const stock = (litres: number) =>
  `INSERT INTO warehouse_stock (resource_version_id, warehouse_id, fuel_type_id, stock_l)
   SELECT resource_version_id, 'WH-T1', 'P95', ${litres} FROM resource_version LIMIT 1`;

/** A forecast row; by default with the uncertain sentence exactly below 70% (P5-T4). */
const forecast = (
  confidence: number,
  dayCount = 7,
  reason: string | null = confidence < 70 ? 'Confidence is low.' : null,
) =>
  `INSERT INTO forecast (forecast_id, station_id, fuel_type_id, reference_date, model_version,
     input_version, daily_values, factors, overall_confidence, baseline, baseline_note,
     uncertain_reason)
   VALUES ('FC-BVA', 'ST-T1', 'P95', '2026-11-02', 'fc-sim-1.1.0', 'in-bva', '${days(dayCount)}', '[]',
     ${confidence}, 'own', NULL, ${reason === null ? 'NULL' : `'${reason}'`})`;

/** A route of T-T2 (T-T1 already has trip 1 in the fixture plan). */
const route = (tripNo: number, times?: { departure: string; return: string }) =>
  `INSERT INTO route (plan_id, tanker_id, trip_no, driver_id, color, compartment_plan, est_departure,
     est_return, km, minutes, litres${times ? ', actual_departure, actual_return' : ''})
   SELECT plan_id, 'T-T2', ${tripNo}, 'D-T1', 'route-2', '[]', '2026-11-03T10:00:00Z',
     '2026-11-03T12:00:00Z', 10, 60, 1000${times ? `, '${times.departure}', '${times.return}'` : ''}
   FROM plan LIMIT 1`;

const stop = (order: number) =>
  `INSERT INTO stop (route_id, plan_id, station_id, stop_order, est_arrival, priority_rank, risk_level,
     reason, uncertain)
   SELECT route_id, plan_id, 'ST-T2', ${order}, '2026-11-03T05:10:00Z', 2, 'low', 'Low risk.', false
   FROM route LIMIT 1`;

const quantity = (recommended: number, final: number) =>
  `INSERT INTO stop_quantity (stop_id, fuel_type_id, recommended_l, final_l)
   SELECT stop_id, 'DIESEL', ${recommended}, ${final} FROM stop LIMIT 1`;

const correlation = (length: number) =>
  `INSERT INTO decision_log_entry (entry_id, decided_at, user_id, scope, plan_id, delivery_day, decision,
     original_recommendation, final_version, was_edited, input_versions, correlation_id)
   SELECT gen_random_uuid(), now(), '${MANAGER_ID}', 'plan', plan_id, '2026-11-03', 'approved', '{}', '{}',
     false, '{}', '${'c'.repeat(length)}' FROM plan LIMIT 1`;

// ---- The boundaries, by table ----

const CAPACITY = 14_000;
const GROUPS: [string, Probe[]][] = [
  [
    'tank (TBL-07): level 0..capacity, safety stock 0..capacity − 1, capacity > 0',
    [
      rejected('tank level = −1', tank(CAPACITY, 3000, -1), 'tank_level_check'),
      accepted('tank level = 0', tank(CAPACITY, 3000, 0)),
      accepted('tank level = capacity', tank(CAPACITY, 3000, CAPACITY)),
      rejected('tank level = capacity + 1', tank(CAPACITY, 3000, CAPACITY + 1), 'tank_level_check'),
      rejected('safety stock = −1', tank(CAPACITY, -1, 5000), 'tank_safety_stock_check'),
      accepted('safety stock = 0', tank(CAPACITY, 0, 5000)),
      accepted('safety stock = capacity − 1', tank(CAPACITY, CAPACITY - 1, 5000)),
      rejected(
        'safety stock = capacity',
        tank(CAPACITY, CAPACITY, 5000),
        'tank_safety_stock_check',
      ),
      rejected('tank capacity = 0', tank(0, 0, 0), 'tank_capacity_check'),
      accepted('tank capacity = 1', tank(1, 0, 1)),
    ],
  ],
  [
    'tanker and compartments (TBL-08, TBL-09): capacity, consumption, position and size',
    [
      rejected('tanker capacity = 0', tanker(0, '0.35'), 'tanker_capacity_check'),
      accepted('tanker capacity = 1', tanker(1, '0.35')),
      rejected('tanker consumption = 0 L/km', tanker(20_000, '0'), 'tanker_consumption_check'),
      accepted('tanker consumption = 0.001 L/km', tanker(20_000, '0.001')),
      rejected(
        'compartment position = 0',
        compartment(0, 100),
        'tanker_compartment_position_check',
      ),
      accepted('compartment position = 1', compartment(1, 100)),
      rejected('compartment size = 0 L', compartment(1, 0), 'tanker_compartment_size_check'),
      accepted('compartment size = 1 L', compartment(1, 1)),
    ],
  ],
  [
    'station and warehouse (TBL-05, TBL-06): latitude −90..90, longitude −180..180, window open < close',
    [
      rejected(
        'station latitude = −90.000001',
        station('-90.000001', '10'),
        'station_latitude_check',
      ),
      accepted('station latitude = −90', station('-90', '10')),
      accepted('station latitude = 90', station('90', '10')),
      rejected(
        'station latitude = 90.000001',
        station('90.000001', '10'),
        'station_latitude_check',
      ),
      rejected(
        'station longitude = −180.000001',
        station('36.8', '-180.000001'),
        'station_longitude_check',
      ),
      accepted('station longitude = −180', station('36.8', '-180')),
      accepted('station longitude = 180', station('36.8', '180')),
      rejected(
        'station longitude = 180.000001',
        station('36.8', '180.000001'),
        'station_longitude_check',
      ),
      rejected(
        'warehouse latitude = −90.000001',
        warehouse('-90.000001', '10'),
        'warehouse_latitude_check',
      ),
      accepted('warehouse latitude = −90', warehouse('-90', '10')),
      accepted('warehouse latitude = 90', warehouse('90', '10')),
      rejected(
        'warehouse latitude = 90.000001',
        warehouse('90.000001', '10'),
        'warehouse_latitude_check',
      ),
      rejected(
        'warehouse longitude = −180.000001',
        warehouse('36.8', '-180.000001'),
        'warehouse_longitude_check',
      ),
      accepted('warehouse longitude = −180', warehouse('36.8', '-180')),
      accepted('warehouse longitude = 180', warehouse('36.8', '180')),
      rejected(
        'warehouse longitude = 180.000001',
        warehouse('36.8', '180.000001'),
        'warehouse_longitude_check',
      ),
      rejected(
        'delivery window closing at its opening time',
        station('36.8', '10', '05:00', '05:00'),
        'station_window_check',
      ),
      accepted(
        'delivery window closing 1 s after it opens',
        station('36.8', '10', '05:00', '05:00:01'),
      ),
    ],
  ],
  [
    'sales and distances (TBL-15, TBL-25): litres ≥ 0, km > 0, minutes > 0',
    [
      rejected('litres sold = −1', sales(-1), 'sales_history_litres_check'),
      accepted('litres sold = 0', sales(0)),
      rejected('distance = 0 km', distance('0', 1), 'distance_entry_km_check'),
      accepted('distance = 0.01 km', distance('0.01', 1)),
      rejected('driving time = 0 min', distance('1', 0), 'distance_entry_minutes_check'),
      accepted('driving time = 1 min', distance('1', 1)),
    ],
  ],
  [
    'users and resources (TBL-01, TBL-11, TBL-14): login 3..40 characters, version ≥ 1, stock ≥ 0',
    [
      rejected('login of 2 characters', login(2), 'app_user_login_length_check'),
      accepted('login of 3 characters', login(3)),
      accepted('login of 40 characters', login(40)),
      // The varchar(40) column refuses it first (22001), so the CHECK never sees 41 characters.
      rejected('login of 41 characters', login(41), 'varchar(40)', STRING_TOO_LONG),
      rejected('resource version_no = 0', resourceVersion(0), 'resource_version_version_no_check'),
      accepted('resource version_no = 1', resourceVersion(1)),
      rejected('warehouse stock = −1 L', stock(-1), 'warehouse_stock_stock_check'),
      accepted('warehouse stock = 0 L', stock(0)),
    ],
  ],
  [
    'forecast (TBL-17): confidence 0..100 %, exactly 7 days',
    [
      rejected('forecast confidence = −1 %', forecast(-1), 'forecast_confidence_check'),
      accepted('forecast confidence = 0 %', forecast(0)),
      accepted('forecast confidence = 100 %', forecast(100)),
      rejected('forecast confidence = 101 %', forecast(101), 'forecast_confidence_check'),
      rejected('forecast of 6 days', forecast(80, 6), 'forecast_daily_values_check'),
      accepted('forecast of 7 days', forecast(80, 7)),
      rejected('forecast of 8 days', forecast(80, 8), 'forecast_daily_values_check'),
      accepted('forecast 69 % with an uncertain sentence', forecast(69, 7, 'Confidence is 69%.')),
      rejected(
        'forecast 69 % without one',
        forecast(69, 7, null),
        'forecast_uncertain_reason_check',
      ),
      accepted('forecast 70 % without one', forecast(70, 7, null)),
      rejected(
        'forecast 70 % with one',
        forecast(70, 7, 'Confidence is 70%.'),
        'forecast_uncertain_reason_check',
      ),
    ],
  ],
  [
    'route and stop (TBL-19, TBL-20): trip 1..2, return after departure, stop order ≥ 1',
    [
      rejected('trip_no = 0', route(0), 'route_trip_no_check'),
      accepted('trip_no = 1', route(1)),
      accepted('trip_no = 2', route(2)),
      rejected('trip_no = 3', route(3), 'route_trip_no_check'),
      rejected(
        'actual return = actual departure',
        route(2, { departure: '2026-11-03T10:00:00Z', return: '2026-11-03T10:00:00Z' }),
        'route_actual_times_check',
      ),
      accepted(
        'actual return = actual departure + 1 s',
        route(2, { departure: '2026-11-03T10:00:00Z', return: '2026-11-03T10:00:01Z' }),
      ),
      rejected('stop order = 0', stop(0), 'stop_order_check'),
      accepted('stop order = 1', stop(1)),
    ],
  ],
  [
    'stop quantities (TBL-21): recommended ≥ 0 in steps of 100 L, final ≥ 0',
    [
      rejected(
        'recommended quantity = −100 L',
        quantity(-100, 0),
        'stop_quantity_recommended_check',
      ),
      accepted('recommended quantity = 0 L', quantity(0, 0)),
      rejected('recommended quantity = 50 L', quantity(50, 0), 'stop_quantity_recommended_check'),
      accepted('recommended quantity = 100 L', quantity(100, 0)),
      rejected('final quantity = −1 L', quantity(100, -1), 'stop_quantity_final_check'),
      accepted('final quantity = 0 L', quantity(100, 0)),
    ],
  ],
  [
    'decision log (TBL-24): correlation ID of 1..100 safe characters',
    [
      rejected(
        'correlation ID of 0 characters',
        correlation(0),
        'decision_log_entry_correlation_id_check',
      ),
      accepted('correlation ID of 1 character', correlation(1)),
      accepted('correlation ID of 100 characters', correlation(100)),
      // Also a varchar(100) column: the type refuses 101 characters first (22001), as for logins.
      rejected(
        'correlation ID of 101 characters',
        correlation(101),
        'varchar(100)',
        STRING_TOO_LONG,
      ),
    ],
  ],
];

describe('CHECK constraints: Boundary Value Analysis (P2-T8)', () => {
  const schema = new TestSchema();
  let db: Client;

  /** Runs the SQL in a transaction that is always rolled back; returns the error, or null if it passed. */
  async function probe(sql: string): Promise<DatabaseError | null> {
    await db.query('BEGIN');
    try {
      await db.query(sql);
      return null;
    } catch (error) {
      return error as DatabaseError;
    } finally {
      await db.query('ROLLBACK');
    }
  }

  beforeAll(async () => {
    await schema.create();
    db = new Client({ connectionString: schema.appUrl });
    await db.connect();
    // The rows the probes point at, written as venzini_app.
    await db.query(`
      INSERT INTO fuel_type (fuel_type_id, name, display_order) VALUES ('P95', 'Petrol 95', 1), ('DIESEL', 'Diesel', 2);
      INSERT INTO warehouse (warehouse_id, name, latitude, longitude, source)
        VALUES ('WH-T1', 'Test Depot', 36.88, 10.215, 'simulated');
      INSERT INTO station (station_id, name, latitude, longitude, region, window_open, window_close, source)
        VALUES ('ST-T1', 'Station One', 36.86, 10.19, 'Tunis North', '05:00', '20:00', 'simulated'),
               ('ST-T2', 'Station Two', 36.85, 10.18, 'Tunis North', '05:00', '20:00', 'simulated');
      INSERT INTO tank (station_id, fuel_type_id, capacity_l, safety_stock_l, current_level_l, level_updated_at)
        VALUES ('ST-T1', 'P95', 18000, 3000, 9000, now());
      INSERT INTO driver (driver_id, full_name, home_warehouse_id) VALUES ('D-T1', 'Test Driver', 'WH-T1');
      BEGIN;
      INSERT INTO tanker (tanker_id, capacity_l, consumption_l_per_km, home_warehouse_id, source)
        VALUES ('T-T1', 20000, 0.35, 'WH-T1', 'simulated'), ('T-T2', 20000, 0.35, 'WH-T1', 'simulated');
      INSERT INTO tanker_compartment (tanker_id, position, size_l) VALUES ('T-T1', 1, 20000), ('T-T2', 1, 20000);
      COMMIT;
      INSERT INTO app_user (id, full_name, login, password_hash, role)
        VALUES ('${MANAGER_ID}', 'Sara M.', 'sara.m', 'hash', 'manager');
      INSERT INTO resource_version (delivery_day, version_no, saved_by, saved_at)
        VALUES ('2026-11-03', 1, '${MANAGER_ID}', now());
      INSERT INTO plan (delivery_day, kind, resource_version_id, data_version, model_versions, status,
          is_current, total_km, total_minutes, total_litres, created_by)
        SELECT '2026-11-03', 'optimal', resource_version_id, 'data-1', '{}', 'draft', false, 41.5, 296, 4000,
          '${MANAGER_ID}' FROM resource_version;
    `);
    // One route (trip 1 of T-T1) and one stop (ST-T1, order 1) for the stop and quantity probes.
    await db.query(`INSERT INTO route (plan_id, tanker_id, trip_no, driver_id, color, compartment_plan,
        est_departure, est_return, km, minutes, litres)
      SELECT plan_id, 'T-T1', 1, 'D-T1', 'route-1', '[]', '2026-11-03T04:00:00Z', '2026-11-03T08:56:00Z',
        41.5, 296, 4000 FROM plan`);
    await db.query(`INSERT INTO stop (route_id, plan_id, station_id, stop_order, est_arrival, priority_rank,
        risk_level, reason, uncertain)
      SELECT route_id, plan_id, 'ST-T1', 1, '2026-11-03T05:10:00Z', 1, 'high', 'High risk.', false
      FROM route`);
  });

  afterAll(async () => {
    await db?.end();
    await schema.drop();
  });

  for (const [group, probes] of GROUPS)
    describe(group, () => {
      it.each(probes.map((p) => [p.name, p] as const))('%s', async (_name, p) => {
        const error = await probe(p.sql);
        if (!p.refusedBy) {
          expect(error?.message ?? null).toBeNull();
          return;
        }
        expect(error?.code).toBe(p.code);
        if (p.code === CHECK_VIOLATION) expect(error?.constraint).toBe(p.refusedBy);
      });
    });
});
