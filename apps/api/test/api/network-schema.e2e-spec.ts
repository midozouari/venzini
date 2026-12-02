// P2-T1 network tables (SDD 5.5.3, 5.5.4) in a real PostgreSQL (venzini_test, own schema, created from
// the migrations). Connected as the runtime role venzini_app, as the API is: checks that the tables exist,
// that valid rows are accepted, that the database itself refuses invalid ones, and that venzini_app
// cannot change the schema.
import { Client, type DatabaseError } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestSchema } from '../support/test-app';

const NETWORK_TABLES = [
  'distance_entry',
  'driver',
  'external_factor',
  'fuel_type',
  'parameter',
  'sales_history',
  'station',
  'tank',
  'tanker',
  'tanker_compartment',
  'warehouse',
];

describe('network tables (P2-T1, SDD 5.5)', () => {
  const schema = new TestSchema();
  let db: Client;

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

  beforeAll(async () => {
    await schema.create();
    db = new Client({ connectionString: schema.appUrl });
    await db.connect();
    // A small valid network, written as venzini_app.
    await db.query(`
      INSERT INTO fuel_type (fuel_type_id, name, display_order) VALUES ('P95', 'Petrol 95', 1), ('DIESEL', 'Diesel', 2);
      INSERT INTO warehouse (warehouse_id, name, latitude, longitude, source)
        VALUES ('WH-T1', 'Test Depot', 36.88, 10.215, 'simulated');
      INSERT INTO station (station_id, name, latitude, longitude, region, window_open, window_close, serving_warehouse_id, source)
        VALUES ('ST-T1', 'Test Station', 36.862, 10.193, 'Tunis North', '05:00', '20:00', 'WH-T1', 'simulated');
      INSERT INTO tank (station_id, fuel_type_id, capacity_l, safety_stock_l, current_level_l, level_updated_at)
        VALUES ('ST-T1', 'P95', 18000, 3000, 2571, now());
      INSERT INTO driver (driver_id, full_name, home_warehouse_id) VALUES ('D-T1', 'Test Driver', 'WH-T1');
      INSERT INTO sales_history (station_id, fuel_type_id, sale_date, litres_sold, source)
        VALUES ('ST-T1', 'P95', '2026-11-01', 4200, 'simulated');
      INSERT INTO external_factor (factor_date, area, kind, value, source)
        VALUES ('2026-11-03', 'Tunis North', 'weather', '{"temp_c": 18, "condition": "clear"}', 'simulated');
      INSERT INTO distance_entry (from_point_id, to_point_id, km, minutes, source)
        VALUES ('WH-T1', 'ST-T1', 3.25, 4, 'simulated');
      INSERT INTO parameter (key, valid_from, value, unit) VALUES ('fuel_price_usd_per_l', '2026-01-01', 0.85, 'USD/L');
    `);
    await db.query('BEGIN');
    await db.query(`INSERT INTO tanker (tanker_id, capacity_l, consumption_l_per_km, home_warehouse_id, source)
      VALUES ('T-T1', 20000, 0.35, 'WH-T1', 'simulated')`);
    await db.query(`INSERT INTO tanker_compartment (tanker_id, position, size_l)
      VALUES ('T-T1', 1, 12000), ('T-T1', 2, 8000)`);
    await db.query('COMMIT');
  });

  afterAll(async () => {
    await db?.end();
    await schema.drop();
  });

  it('creates exactly the 11 network tables, with no other table yet', async () => {
    const { rows } = await db.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = current_schema() AND table_name <> '_prisma_migrations' ORDER BY table_name`,
    );
    expect(rows.map((row) => row.table_name)).toEqual(NETWORK_TABLES);
  });

  it('accepts a valid network and fills the defaults', async () => {
    const station = await db.query(
      'SELECT status, created_at, updated_at, window_open::text FROM station',
    );
    expect(station.rows[0]).toMatchObject({ status: 'active', window_open: '05:00:00' });
    expect(station.rows[0].created_at).toBeInstanceOf(Date);
    const compartments = await db.query(
      "SELECT sum(size_l)::int AS total FROM tanker_compartment WHERE tanker_id = 'T-T1'",
    );
    expect(compartments.rows[0].total).toBe(20000);
  });

  describe('tank (TBL-07)', () => {
    const insert = (level: string, readAt: string, safety = 3000) =>
      `INSERT INTO tank (station_id, fuel_type_id, capacity_l, safety_stock_l, current_level_l, level_updated_at)
       VALUES ('ST-T1', 'DIESEL', 14000, ${safety}, ${level}, ${readAt})`;

    it('refuses a level above the capacity or below 0', async () => {
      expect((await rejection(insert('14001', 'now()'))).constraint).toBe('tank_level_check');
      expect((await rejection(insert('-1', 'now()'))).constraint).toBe('tank_level_check');
    });

    it('refuses a safety stock that is not below the capacity', async () => {
      expect((await rejection(insert('5000', 'now()', 14000))).constraint).toBe(
        'tank_safety_stock_check',
      );
    });

    it('refuses a level without its reading time, and the other way round', async () => {
      expect((await rejection(insert('5000', 'NULL'))).constraint).toBe('tank_level_reading_check');
      expect((await rejection(insert('NULL', 'now()'))).constraint).toBe(
        'tank_level_reading_check',
      );
    });

    it('accepts a tank with no level reading ("Data unavailable", ERR-DATA-01, P2-T1 deviation)', async () => {
      await db.query(insert('NULL', 'NULL'));
      const { rows } = await db.query(
        "SELECT current_level_l, level_updated_at FROM tank WHERE fuel_type_id = 'DIESEL'",
      );
      expect(rows[0]).toEqual({ current_level_l: null, level_updated_at: null });
    });
  });

  describe('station and warehouse (TBL-05, TBL-06)', () => {
    it('refuses a delivery window that does not open before it closes', async () => {
      const error = await rejection(`INSERT INTO station
        (station_id, name, latitude, longitude, region, window_open, window_close, source)
        VALUES ('ST-T2', 'Bad Window', 36.8, 10.1, 'Tunis North', '20:00', '05:00', 'simulated')`);
      expect(error.constraint).toBe('station_window_check');
    });

    it('refuses coordinates out of range', async () => {
      const error =
        await rejection(`INSERT INTO warehouse (warehouse_id, name, latitude, longitude, source)
        VALUES ('WH-T2', 'Nowhere', 91, 10, 'simulated')`);
      expect(error.constraint).toBe('warehouse_latitude_check');
    });

    it('never deletes master data still in use (ON DELETE RESTRICT)', async () => {
      const error = await rejection("DELETE FROM warehouse WHERE warehouse_id = 'WH-T1'");
      expect(error.code).toBe('23503');
    });
  });

  describe('tanker capacity = sum of its compartments (SDD 5.5.4, BR-31)', () => {
    it('refuses, at commit, a tanker whose compartments do not add up', async () => {
      const error = await commitRejection([
        `INSERT INTO tanker (tanker_id, capacity_l, consumption_l_per_km, home_warehouse_id, source)
         VALUES ('T-T2', 30000, 0.4, 'WH-T1', 'simulated')`,
        "INSERT INTO tanker_compartment (tanker_id, position, size_l) VALUES ('T-T2', 1, 25000)",
      ]);
      expect(error.code).toBe('23514');
      expect(error.constraint).toBe('tanker_capacity_matches_compartments');
      const { rowCount } = await db.query("SELECT 1 FROM tanker WHERE tanker_id = 'T-T2'");
      expect(rowCount).toBe(0);
    });

    it('refuses a tanker with no compartment', async () => {
      const error = await commitRejection([
        `INSERT INTO tanker (tanker_id, capacity_l, consumption_l_per_km, home_warehouse_id, source)
         VALUES ('T-T3', 10000, 0.3, 'WH-T1', 'simulated')`,
      ]);
      expect(error.constraint).toBe('tanker_capacity_matches_compartments');
    });

    it('refuses later changes that break the sum, and accepts ones that keep it', async () => {
      expect(
        (
          await commitRejection([
            "DELETE FROM tanker_compartment WHERE tanker_id = 'T-T1' AND position = 2",
          ])
        ).constraint,
      ).toBe('tanker_capacity_matches_compartments');
      expect(
        (await commitRejection(["UPDATE tanker SET capacity_l = 21000 WHERE tanker_id = 'T-T1'"]))
          .constraint,
      ).toBe('tanker_capacity_matches_compartments');

      await db.query('BEGIN');
      await db.query("UPDATE tanker SET capacity_l = 21000 WHERE tanker_id = 'T-T1'");
      await db.query(
        "UPDATE tanker_compartment SET size_l = 9000 WHERE tanker_id = 'T-T1' AND position = 2",
      );
      await db.query('COMMIT');
    });

    it('refuses a compartment position below 1', async () => {
      const error = await rejection(
        "INSERT INTO tanker_compartment (tanker_id, position, size_l) VALUES ('T-T1', 0, 1000)",
      );
      expect(error.constraint).toBe('tanker_compartment_position_check');
    });
  });

  describe('history and reference data (TBL-15, TBL-16, TBL-25, TBL-26)', () => {
    it('refuses negative sales and sales of a tank that does not exist', async () => {
      const negative =
        await rejection(`INSERT INTO sales_history (station_id, fuel_type_id, sale_date, litres_sold, source)
        VALUES ('ST-T1', 'P95', '2026-11-02', -1, 'simulated')`);
      expect(negative.constraint).toBe('sales_history_litres_check');
      const noTank =
        await rejection(`INSERT INTO sales_history (station_id, fuel_type_id, sale_date, litres_sold, source)
        VALUES ('ST-T9', 'P95', '2026-11-02', 100, 'simulated')`);
      expect(noTank.code).toBe('23503');
    });

    it('keeps one external factor per date, area and kind', async () => {
      const error =
        await rejection(`INSERT INTO external_factor (factor_date, area, kind, value, source)
        VALUES ('2026-11-03', 'Tunis North', 'weather', '{"temp_c": 20, "condition": "rain"}', 'simulated')`);
      expect(error.code).toBe('23505');
    });

    it('refuses a distance from a point to itself, and km or minutes not above 0', async () => {
      const insert = (from: string, km: number, minutes: number) =>
        `INSERT INTO distance_entry (from_point_id, to_point_id, km, minutes, source)
         VALUES ('${from}', 'ST-T1', ${km}, ${minutes}, 'simulated')`;
      expect((await rejection(insert('ST-T1', 1, 1))).constraint).toBe(
        'distance_entry_points_check',
      );
      expect((await rejection(insert('ST-T5', 0, 1))).constraint).toBe('distance_entry_km_check');
      expect((await rejection(insert('ST-T5', 1, 0))).constraint).toBe(
        'distance_entry_minutes_check',
      );
    });

    it('keeps parameter history by valid_from', async () => {
      await db.query(`INSERT INTO parameter (key, valid_from, value, unit)
        VALUES ('fuel_price_usd_per_l', '2026-06-01', 0.9, 'USD/L')`);
      const { rows } = await db.query(
        `SELECT value::text FROM parameter WHERE key = 'fuel_price_usd_per_l' AND valid_from <= now()
         ORDER BY valid_from DESC LIMIT 1`,
      );
      expect(rows[0].value).toBe('0.9000');
    });
  });

  describe('runtime role venzini_app (SDD 5.5.5)', () => {
    it('cannot change or create tables', async () => {
      expect((await rejection('ALTER TABLE station ADD COLUMN extra integer')).code).toBe('42501');
      expect((await rejection('DROP TABLE distance_entry')).code).toBe('42501');
      expect((await rejection('CREATE TABLE extra (id integer)')).code).toBe('42501');
    });
  });
});
