// P5-T4 API-19 Forecast totals through HTTP, the real Nest app and PostgreSQL (SDD 5.6.4, FR-85, D-17):
// - decision table: no session → 401; manager both levels → 200; dispatcher warehouse → 200, network →
//   403; admin → 403;
// - equivalence partitioning: missing or unknown level, `warehouse` with level=network → 400; unknown
//   fuel or warehouse → 404;
// - gray box: the totals equal the sums of the 20 API-10 forecasts of each fuel (litres, band, uncertain
//   share), the warehouse groups add up to the network, a station without a serving warehouse is in a
//   manager-only null group, a dispatcher never sees a station ID, no usable sales excludes every
//   station with ERR-DATA-01, and the totals answer in under 3 s (NFR-02).
// Every success body is parsed with the ForecastTotals contract.
import { Forecast, ForecastTotals, round1 } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { useApiSuite } from '../support/api-suite';

const suite = useApiSuite();
const URL = '/api/v1/forecasts/totals';
type Role = 'manager' | 'dispatcher' | 'admin';

async function get(query: Record<string, string>, role: Role = 'manager') {
  return suite
    .http()
    .get(URL)
    .query(query)
    .set('Cookie', await suite.loginAs(role));
}

async function totalsOf(query: Record<string, string>, role: Role = 'manager') {
  const res = await get(query, role);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ForecastTotals.parse(res.body);
}

const STATIONS = Array.from({ length: 20 }, (_, i) => `ST${String(i + 1).padStart(3, '0')}`);
const SERVING: Record<string, string> = {
  WH_NOR: 'ST001 ST002 ST003 ST004 ST005 ST007',
  WH_RIV: 'ST006 ST008 ST011 ST012 ST013 ST014 ST019',
  WH_SUD: 'ST009 ST010 ST015 ST016 ST017 ST018 ST020',
};
const servedBy = (wh: string) => SERVING[wh.replace('-', '_')]!.split(' ');

/** The 20 API-10 forecasts of a fuel. */
async function stationForecasts(fuel: string): Promise<Forecast[]> {
  const cookie = await suite.loginAs('manager');
  const out: Forecast[] = [];
  for (const station of STATIONS) {
    const res = await suite
      .http()
      .get('/api/v1/forecasts')
      .query({ station, fuel })
      .set('Cookie', cookie);
    expect(res.status, station).toBe(200);
    out.push(Forecast.parse(res.body));
  }
  return out;
}

/** The FR-85 sums of some forecasts, day by day. */
function expectedDays(forecasts: readonly Forecast[]) {
  return forecasts[0]!.daily.map((d, i) => {
    const total = forecasts.reduce((s, f) => s + f.daily[i]!.litres, 0);
    const uncertain = forecasts
      .filter((f) => f.uncertain)
      .reduce((s, f) => s + f.daily[i]!.litres, 0);
    return {
      date: d.date,
      total_l: total,
      band_low: forecasts.reduce((s, f) => s + f.daily[i]!.band_low, 0),
      band_high: forecasts.reduce((s, f) => s + f.daily[i]!.band_high, 0),
      uncertain_share_pct: round1((uncertain / total) * 100),
    };
  });
}

describe('API-19 access (decision table, D-17)', () => {
  it('no session → 401 ERR-AUTH-05', async () => {
    const res = await suite.http().get(URL).query({ level: 'warehouse', fuel: 'DIESEL' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('ERR-AUTH-05');
  });

  it.each([
    ['dispatcher', 'network'],
    ['admin', 'network'],
    ['admin', 'warehouse'],
  ] as const)('%s at %s level → 403 ERR-AUTH-04', async (role, level) => {
    const res = await get({ level, fuel: 'DIESEL' }, role);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ERR-AUTH-04');
  });

  it('the manager reads both levels, the dispatcher the warehouse level, in under 3 s', async () => {
    const started = Date.now();
    await totalsOf({ level: 'network', fuel: 'P95' });
    expect(Date.now() - started).toBeLessThan(3000);
    await totalsOf({ level: 'warehouse', fuel: 'P95' });
    await totalsOf({ level: 'warehouse', fuel: 'P95' }, 'dispatcher');
  });
});

describe('API-19 sums (FR-85)', () => {
  it.each(['P95', 'DIESEL'])(
    '%s: the network total equals the sums of the 20 station forecasts',
    async (fuel) => {
      const forecasts = await stationForecasts(fuel);
      const t = await totalsOf({ level: 'network', fuel });
      expect(t).toEqual({
        level: 'network',
        fuel_type_id: fuel,
        reference_date: '2026-11-02',
        groups: [{ warehouse_id: null, days: expectedDays(forecasts) }],
        excluded: [],
        excluded_count: 0,
      });
    },
  );

  it('each warehouse group sums its stations; together they make the network total', async () => {
    const forecasts = await stationForecasts('DIESEL');
    const t = await totalsOf({ level: 'warehouse', fuel: 'DIESEL' });
    expect(t.groups.map((g) => g.warehouse_id)).toEqual(['WH-NOR', 'WH-RIV', 'WH-SUD']);
    for (const g of t.groups)
      expect(g.days, g.warehouse_id!).toEqual(
        expectedDays(forecasts.filter((f) => servedBy(g.warehouse_id!).includes(f.station_id))),
      );
    const network = await totalsOf({ level: 'network', fuel: 'DIESEL' });
    network.groups[0]!.days.forEach((d, i) => {
      expect(t.groups.reduce((s, g) => s + g.days[i]!.total_l, 0)).toBe(d.total_l);
      expect(t.groups.reduce((s, g) => s + g.days[i]!.band_low, 0)).toBe(d.band_low);
      expect(t.groups.reduce((s, g) => s + g.days[i]!.band_high, 0)).toBe(d.band_high);
    });
  });

  it('warehouse=WH-RIV gives only its group, for the manager and the dispatcher alike', async () => {
    const manager = await totalsOf({ level: 'warehouse', fuel: 'P95', warehouse: 'WH-RIV' });
    const dispatcher = await totalsOf(
      { level: 'warehouse', fuel: 'P95', warehouse: 'WH-RIV' },
      'dispatcher',
    );
    expect(manager.groups.map((g) => g.warehouse_id)).toEqual(['WH-RIV']);
    expect(dispatcher).toEqual(manager);
  });
});

describe('API-19 refusals (equivalence partitioning)', () => {
  it.each([
    // A missing enum is ERR-VAL-02 in the shared validation (toValidationFailure), not ERR-VAL-01.
    ['no level', { fuel: 'P95' }, 'ERR-VAL-02', 'level'],
    ['an unknown level', { level: 'region', fuel: 'P95' }, 'ERR-VAL-02', 'level'],
    ['no fuel', { level: 'network' }, 'ERR-VAL-01', 'fuel'],
    [
      'warehouse at network level',
      { level: 'network', fuel: 'P95', warehouse: 'WH-RIV' },
      'ERR-VAL-02',
      'warehouse',
    ],
  ])('%s → 400', async (_label, query, code, field) => {
    const res = await get(query);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code, field });
  });

  it('warehouse at network level reads "Warehouse: is only allowed at warehouse level"', async () => {
    const res = await get({ level: 'network', fuel: 'P95', warehouse: 'WH-RIV' });
    expect(res.body.error.message).toBe('Warehouse: is only allowed at warehouse level');
  });

  it.each([
    ['an unknown fuel', { level: 'network', fuel: 'LPG' }],
    ['an unknown warehouse', { level: 'warehouse', fuel: 'P95', warehouse: 'WH-XXX' }],
  ])('%s → 404 ERR-API-01', async (_label, query) => {
    const res = await get(query);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('ERR-API-01');
  });
});

// Change the stations and the sales: kept last in the file.
describe('API-19 stations without a warehouse, and excluded stations', () => {
  it('a station without a serving warehouse is in a null group for the manager only', async () => {
    await suite.db.query(
      "UPDATE station SET serving_warehouse_id = NULL WHERE station_id = 'ST014'",
    );
    const manager = await totalsOf({ level: 'warehouse', fuel: 'P95' });
    const dispatcher = await totalsOf({ level: 'warehouse', fuel: 'P95' }, 'dispatcher');
    const network = await totalsOf({ level: 'network', fuel: 'P95' });
    expect(manager.groups.map((g) => g.warehouse_id)).toEqual(['WH-NOR', 'WH-RIV', 'WH-SUD', null]);
    expect(dispatcher.groups.map((g) => g.warehouse_id)).toEqual(['WH-NOR', 'WH-RIV', 'WH-SUD']);
    const st014 = (await stationForecasts('P95')).find((f) => f.station_id === 'ST014')!;
    expect(manager.groups[3]!.days).toEqual(expectedDays([st014]));
    network.groups[0]!.days.forEach((d, i) =>
      expect(manager.groups.reduce((s, g) => s + g.days[i]!.total_l, 0)).toBe(d.total_l),
    );
    // A null group of the warehouse level never appears for one warehouse.
    const one = await totalsOf({ level: 'warehouse', fuel: 'P95', warehouse: 'WH-RIV' });
    expect(one.groups.map((g) => g.warehouse_id)).toEqual(['WH-RIV']);
    await suite.db.query(
      "UPDATE station SET serving_warehouse_id = 'WH-RIV' WHERE station_id = 'ST014'",
    );
  });

  it('no usable sales of a fuel excludes every station with ERR-DATA-01; the dispatcher gets only the count', async () => {
    await suite.db.query("DELETE FROM sales_history WHERE fuel_type_id = 'DIESEL'");
    const manager = await totalsOf({ level: 'network', fuel: 'DIESEL' });
    expect(manager.groups).toEqual([]);
    expect(manager.excluded_count).toBe(20);
    expect(manager.excluded).toEqual(
      STATIONS.map((s) => ({ station_id: s, reason: `Data unavailable for ${s}.` })),
    );
    const byWarehouse = await totalsOf({ level: 'warehouse', fuel: 'DIESEL', warehouse: 'WH-NOR' });
    expect(byWarehouse.excluded.map((e) => e.station_id)).toEqual(servedBy('WH-NOR'));
    expect(byWarehouse.excluded_count).toBe(6);
    const dispatcher = await totalsOf({ level: 'warehouse', fuel: 'DIESEL' }, 'dispatcher');
    expect(dispatcher).toEqual({
      level: 'warehouse',
      fuel_type_id: 'DIESEL',
      reference_date: '2026-11-02',
      groups: [],
      excluded: [],
      excluded_count: 20,
    });
    expect(JSON.stringify(dispatcher)).not.toMatch(/ST0\d\d/);
  });

  it('no sales at all → 422 ERR-DATA-01 for the network, for the manager and the dispatcher (QA-P5-04)', async () => {
    await suite.db.query('DELETE FROM sales_history');
    for (const [query, role] of [
      [{ level: 'network', fuel: 'P95' }, 'manager'],
      [{ level: 'warehouse', fuel: 'P95' }, 'dispatcher'],
    ] as const) {
      const res = await get(query, role);
      expect(res.status, role).toBe(422);
      expect(res.body.error, role).toEqual({
        code: 'ERR-DATA-01',
        message: 'Data unavailable for the network.',
      });
    }
  });
});
