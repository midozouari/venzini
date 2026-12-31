// P5-T4 API-10 Forecast through HTTP, the real Nest app and PostgreSQL (SDD 5.6.4, FR-17 to FR-23,
// FR-83, BR-27, NFR-13; TBL-17):
// - decision table: no session, manager, dispatcher, admin → 401, 200, 403, 403;
// - equivalence partitioning: unknown station, inactive station, fuel the station has no tank of,
//   unknown fuel → 404 ERR-API-01; missing or malformed parameters → 400;
// - boundary values: ref_date = latest, latest + 1 day, latest − 364, latest − 365 (P5-T4 window);
// - gray box: the stored row is reused (one row per input, also for 2 and 5 simultaneous requests),
//   only rows of the bound engine are read, the tank level factor appears only for the default date,
//   ST017 (no level) gets TPL-FC-26, a sale after a past reference date changes nothing, and no usable
//   sales anywhere is 422 ERR-DATA-01.
// Every success body is parsed with the Forecast contract.
import { fillTemplate, Forecast, formatMessage } from '@venzini/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { ForecastEngine } from '../../src/forecast/engine/forecast-engine';
import { FORECAST_ENGINE } from '../../src/forecast/forecast.tokens';
import { useApiSuite } from '../support/api-suite';

// These cases name fc-stat-1.0.0 on purpose: the formula alone, which is also the way back of P9-T5. The
// engine that chooses is in forecast-engine-choice.e2e-spec.ts.
const suite = useApiSuite({ forecastEngine: 'formula' });
const URL = '/api/v1/forecasts';
const LATEST = '2026-11-02';

async function get(
  query: Record<string, string>,
  role: 'manager' | 'dispatcher' | 'admin' = 'manager',
) {
  return suite
    .http()
    .get(URL)
    .query(query)
    .set('Cookie', await suite.loginAs(role));
}

async function forecastOf(query: Record<string, string>): Promise<Forecast> {
  const res = await get(query);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return Forecast.parse(res.body);
}

async function rowsOf(station: string, fuel: string, ref = LATEST): Promise<number> {
  const { rows } = await suite.db.query<{ n: string }>(
    `SELECT count(*) AS n FROM forecast WHERE station_id = $1 AND fuel_type_id = $2
        AND reference_date = $3 AND model_version = 'fc-stat-1.0.0'`,
    [station, fuel, ref],
  );
  return Number(rows[0]!.n);
}

describe('API-10 access (decision table)', () => {
  it('no session → 401 ERR-AUTH-05', async () => {
    const res = await suite.http().get(URL).query({ station: 'ST014', fuel: 'P95' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('ERR-AUTH-05');
  });

  it.each(['dispatcher', 'admin'] as const)('%s → 403 ERR-AUTH-04', async (role) => {
    const res = await get({ station: 'ST014', fuel: 'P95' }, role);
    expect(res.status).toBe(403);
    expect(res.body.error).toEqual({ code: 'ERR-AUTH-04', message: formatMessage('ERR-AUTH-04') });
  });
});

describe('API-10 success', () => {
  it('forecasts ST014 Petrol 95 from the latest sales date with the fixed sentences', async () => {
    const f = await forecastOf({ station: 'ST014', fuel: 'P95' });
    expect(f).toMatchObject({
      station_id: 'ST014',
      fuel_type_id: 'P95',
      reference_date: LATEST,
      status: 'ok',
      model_version: 'fc-stat-1.0.0',
      baseline: 'own',
      baseline_note: null,
      overall_confidence: 62,
      uncertain: true,
      uncertain_reason: 'Confidence is 62%: weather data is missing for 2 of 7 days.',
    });
    expect(f.forecast_id).toMatch(/^FC-20261102-ST014-[0-9a-f]{8}$/);
    expect(f.daily.map((d) => d.litres)).toEqual([523, 648, 642, 716, 648, 570, 618]);
    expect(f.daily[0]).toEqual({
      date: '2026-11-03',
      litres: 523,
      confidence: 82,
      band_low: 423,
      band_high: 623,
    });
    expect(f.factors.map((x) => [x.factor, x.impact_pct, x.available, x.explanation])).toEqual([
      [
        'weather',
        -0.7,
        false,
        'Rainy weather (12 °C) on 05 Nov 2026 lowers demand by 5%; weather is missing for 2 of 7 days.',
      ],
      ['recent_sales', 0, true, 'Recent Petrol 95 sales average 523 L per day on Tuesdays.'],
      [
        'current_tank_level',
        0,
        true,
        'Current stock (2,154 L) runs out on 06 Nov 2026 if no delivery arrives.',
      ],
      [
        'seasonality',
        0,
        true,
        'November demand is usually 11% lower than average; no extra change is applied this week.',
      ],
      ['local_events', 0, true, 'No local events are expected this week.'],
      ['calendar', 0, true, 'No public holidays this week.'],
      ['previous_orders', 0, false, 'Previous orders are not used in this forecast yet.'],
    ]);
    expect(f.recent_actuals).toEqual([
      { date: '2026-10-27', litres: 563 },
      { date: '2026-10-28', litres: 659 },
      { date: '2026-10-29', litres: 703 },
      { date: '2026-10-30', litres: 705 },
      { date: '2026-10-31', litres: 636 },
      { date: '2026-11-01', litres: 589 },
      { date: '2026-11-02', litres: 584 },
    ]);
  });

  it('a short history is forecast from similar stations, capped at 60%, with TPL-FC-09 (FR-83)', async () => {
    const f = await forecastOf({ station: 'ST020', fuel: 'P95' });
    const note = fillTemplate('TPL-FC-09', { station: 'ST020', fuel: 'Petrol 95', pct: '60%' });
    expect(f).toMatchObject({
      baseline: 'similar_stations',
      baseline_note: note,
      uncertain_reason: note,
      overall_confidence: 60,
    });
    expect(f.factors.find((x) => x.factor === 'recent_sales')?.explanation).toBe(
      'Petrol 95 sales at similar stations average 395 L per day on Tuesdays, adjusted to the size of this tank.',
    );
  });

  it('ST017 has no tank level: the tank level factor is not available (TPL-FC-26)', async () => {
    const f = await forecastOf({ station: 'ST017', fuel: 'DIESEL' });
    expect(f.factors.find((x) => x.factor === 'current_tank_level')).toEqual({
      factor: 'current_tank_level',
      impact_pct: 0,
      available: false,
      explanation: 'Current stock is unknown: this station has no tank level.',
    });
  });

  it('reads only rows of the bound engine: the seeded fc-sim-1.1.0 row is never returned', async () => {
    const f = await forecastOf({ station: 'ST001', fuel: 'DIESEL' });
    expect(f.model_version).toBe('fc-stat-1.0.0');
    const { rows } = await suite.db.query<{ model_version: string }>(
      "SELECT model_version FROM forecast WHERE station_id = 'ST001' AND fuel_type_id = 'DIESEL'",
    );
    expect(rows.map((r) => r.model_version).sort((a, b) => a.localeCompare(b))).toEqual([
      'fc-sim-1.1.0',
      'fc-stat-1.0.0',
    ]);
  });

  it('the stored row matches the answer and is reused by the next request (NFR-13)', async () => {
    const first = await forecastOf({ station: 'ST002', fuel: 'P95' });
    const again = await forecastOf({ station: 'ST002', fuel: 'P95' });
    expect(again).toEqual(first);
    expect(await rowsOf('ST002', 'P95')).toBe(1);
    const { rows } = await suite.db.query(
      `SELECT forecast_id, overall_confidence, uncertain, uncertain_reason, baseline_note, daily_values
         FROM forecast WHERE forecast_id = $1`,
      [first.forecast_id],
    );
    expect(rows[0]).toEqual({
      forecast_id: first.forecast_id,
      overall_confidence: first.overall_confidence,
      uncertain: first.uncertain,
      uncertain_reason: first.uncertain_reason,
      baseline_note: first.baseline_note,
      daily_values: first.daily,
    });
  });

  it.each([2, 5])(
    '%i simultaneous identical requests store one row and get the same answer',
    async (n) => {
      const station = n === 2 ? 'ST003' : 'ST004';
      expect(await rowsOf(station, 'DIESEL')).toBe(0);
      const cookie = await suite.loginAs('manager');
      const answers = await Promise.all(
        Array.from({ length: n }, () =>
          suite.http().get(URL).query({ station, fuel: 'DIESEL' }).set('Cookie', cookie),
        ),
      );
      expect(answers.map((a) => a.status)).toEqual(Array(n).fill(200));
      expect(new Set(answers.map((a) => (a.body as Forecast).forecast_id)).size).toBe(1);
      expect(await rowsOf(station, 'DIESEL')).toBe(1);
    },
  );
});

describe('API-10 reference date (boundary values)', () => {
  it('the latest sales date given explicitly is the default: same row, tank level shown', async () => {
    const byDefault = await forecastOf({ station: 'ST005', fuel: 'P95' });
    const explicit = await forecastOf({ station: 'ST005', fuel: 'P95', ref_date: LATEST });
    expect(explicit).toEqual(byDefault);
  });

  it('a past date has no tank level factor and its days start the day after', async () => {
    const f = await forecastOf({ station: 'ST005', fuel: 'P95', ref_date: '2026-10-26' });
    expect(f.reference_date).toBe('2026-10-26');
    expect(f.daily[0]!.date).toBe('2026-10-27');
    expect(f.factors.map((x) => x.factor)).not.toContain('current_tank_level');
    expect(f.factors).toHaveLength(6);
    expect(f.recent_actuals.at(-1)?.date).toBe('2026-10-26');
  });

  it('latest − 364 days is allowed; latest − 365 is 400 ERR-VAL-02', async () => {
    expect((await get({ station: 'ST005', fuel: 'P95', ref_date: '2025-11-03' })).status).toBe(200);
    const res = await get({ station: 'ST005', fuel: 'P95', ref_date: '2025-11-02' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({
      code: 'ERR-VAL-02',
      field: 'ref_date',
      message: "Reference date: can't be before 03 Nov 2025",
    });
  });

  it('latest + 1 day is 400 ERR-VAL-02', async () => {
    const res = await get({ station: 'ST005', fuel: 'P95', ref_date: '2026-11-03' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({
      code: 'ERR-VAL-02',
      field: 'ref_date',
      message: "Reference date: can't be after 02 Nov 2026",
    });
  });
});

describe('API-10 refusals (equivalence partitioning)', () => {
  it.each([
    ['no station', { fuel: 'P95' }, 'ERR-VAL-01', 'station'],
    ['no fuel', { station: 'ST014' }, 'ERR-VAL-01', 'fuel'],
    [
      'a date that is not a day',
      { station: 'ST014', fuel: 'P95', ref_date: '2026-02-30' },
      'ERR-VAL-02',
      'ref_date',
    ],
  ])('%s → 400', async (_label, query, code, field) => {
    const res = await get(query);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code, field });
  });

  it.each([
    ['an unknown station', { station: 'ST999', fuel: 'P95' }],
    ['an unknown fuel', { station: 'ST014', fuel: 'LPG' }],
  ])('%s → 404 ERR-API-01', async (_label, query) => {
    const res = await get(query);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('ERR-API-01');
  });

  it('an inactive station, or a fuel the station has no tank of → 404 ERR-API-01', async () => {
    await suite.db.query(
      `INSERT INTO station (station_id, name, latitude, longitude, region, window_open, window_close,
         serving_warehouse_id, status, source)
       VALUES ('ST-OFF', 'Closed Test', 36.84, 10.27, 'Tunis Centre', '06:00', '18:00', 'WH-RIV',
               'inactive', 'simulated'),
              ('ST-ONE', 'One Fuel Test', 36.85, 10.28, 'Tunis Centre', '06:00', '18:00', 'WH-RIV',
               'active', 'simulated')`,
    );
    await suite.db.query(
      `INSERT INTO tank (station_id, fuel_type_id, capacity_l, safety_stock_l)
       VALUES ('ST-OFF', 'P95', 18000, 3000), ('ST-ONE', 'P95', 18000, 3000)`,
    );
    for (const query of [
      { station: 'ST-OFF', fuel: 'P95' },
      { station: 'ST-ONE', fuel: 'DIESEL' },
    ]) {
      const res = await get(query);
      expect(res.status, JSON.stringify(query)).toBe(404);
      expect(res.body.error.code).toBe('ERR-API-01');
    }
  });
});

// Changes the sales: kept last in the file.
describe('API-10 unexpected engine failure (P5 review, QA-P5-04)', () => {
  it('is passed on as 500 ERR-SYS-01 without details, stores nothing, and the next request works', async () => {
    const engine = suite.app.get<ForecastEngine>(FORECAST_ENGINE, { strict: false });
    const query = { station: 'ST003', fuel: 'P95', ref_date: '2026-09-14' };
    const spy = vi
      .spyOn(engine, 'forecast')
      .mockRejectedValueOnce(new Error('test-only engine failure'));
    try {
      const res = await get(query);
      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        error: { code: 'ERR-SYS-01', message: formatMessage('ERR-SYS-01', {}, 'unexpected') },
      });
      expect(res.text).not.toMatch(/test-only engine failure/);
      expect(await rowsOf('ST003', 'P95', '2026-09-14')).toBe(0);
    } finally {
      spy.mockRestore();
    }
    expect((await forecastOf(query)).reference_date).toBe('2026-09-14');
    expect(await rowsOf('ST003', 'P95', '2026-09-14')).toBe(1);
  });
});

describe('API-10 sales after the reference date, and no usable sales', () => {
  it('a sale added or changed after a past reference date gives the same forecast_id', async () => {
    const query = { station: 'ST006', fuel: 'P95', ref_date: '2026-10-19' };
    const before = await forecastOf(query);
    await suite.db.query(
      `UPDATE sales_history SET litres_sold = litres_sold + 100
        WHERE station_id = 'ST006' AND fuel_type_id = 'P95' AND sale_date = '2026-10-20'`,
    );
    await suite.db.query(
      `INSERT INTO sales_history (station_id, fuel_type_id, sale_date, litres_sold, source)
       VALUES ('ST006', 'P95', '2026-11-03', 700, 'simulated')`,
    );
    const after = await forecastOf(query);
    expect(after.forecast_id).toBe(before.forecast_id);
    expect(after).toEqual(before);
    expect(await rowsOf('ST006', 'P95', '2026-10-19')).toBe(1);
    // A change up to the reference date is a new input: a new row.
    await suite.db.query(
      `UPDATE sales_history SET litres_sold = litres_sold + 100
        WHERE station_id = 'ST006' AND fuel_type_id = 'P95' AND sale_date = '2026-10-19'`,
    );
    expect((await forecastOf(query)).forecast_id).not.toBe(before.forecast_id);
  });

  it('no station has usable sales of the fuel → 422 ERR-DATA-01', async () => {
    await suite.db.query("DELETE FROM sales_history WHERE fuel_type_id = 'DIESEL'");
    const res = await get({ station: 'ST014', fuel: 'DIESEL' });
    expect(res.status).toBe(422);
    expect(res.body.error).toEqual({
      code: 'ERR-DATA-01',
      message: 'Data unavailable for ST014.',
    });
  });

  it('no sales at all (no reference date) → 422 ERR-DATA-01 for the station (QA-P5-04)', async () => {
    await suite.db.query('DELETE FROM sales_history');
    const res = await get({ station: 'ST014', fuel: 'P95' });
    expect(res.status).toBe(422);
    expect(res.body.error).toEqual({
      code: 'ERR-DATA-01',
      message: 'Data unavailable for ST014.',
    });
  });
});
