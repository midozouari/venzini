// P5-T6 API-09 Network overview through HTTP, the real Nest app and PostgreSQL (SDD 5.6.4; FR-14 to FR-16,
// FR-24, FR-27, FR-47, BR-26):
// - decision table: no session, manager, dispatcher, admin → 401, 200, 403, 403;
// - equivalence partitioning of `day`: absent, a day with resources and a plan, a day without either, a
//   malformed day → 400 ERR-VAL-02;
// - the seed (03 Nov 2026): 3 high, 5 medium, 11 low, 1 without data; alerts only for high-risk tanks,
//   shortest time first; levels equal the database;
// - gray box: the latest resource version and the current plan of the day; a missing level or forecast
//   never hides the other tank's risk; an inactive station never appears; the empty, less than 1 hour and
//   1 hour sentences;
// - TC-AI-04b: every number and name in the sentences exists in the data;
// - the mock fixture agrees on the shape and the meaning (hours differ: docs/backlog.md, Phase 8).
// Every success body is parsed with the Network contract, made strict at every level.
import { CSRF_HEADER, CSRF_VALUE, formatMessage, Network, TEMPLATES } from '@venzini/contracts';
import { rawFixtures } from '@venzini/sample-data/fixtures';
import { describe, expect, it } from 'vitest';
import { deepStrict } from '@venzini/sample-data/parity';
import { DRAFT_PLAN_ID, insertDraftPlan } from '../support/draft-plan';
import { useApiSuite } from '../support/api-suite';

const suite = useApiSuite();
const URL = '/api/v1/network';
const STRICT = deepStrict(Network);
const FUEL_NAMES: Record<string, string> = { P95: 'Petrol 95', DIESEL: 'Diesel' };

async function get(
  query: Record<string, string> = {},
  role: 'manager' | 'dispatcher' | 'admin' = 'manager',
) {
  return suite
    .http()
    .get(URL)
    .query(query)
    .set('Cookie', await suite.loginAs(role));
}

async function networkOf(query: Record<string, string> = {}): Promise<Network> {
  const res = await get(query);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  STRICT.parse(res.body);
  return Network.parse(res.body);
}

const stationOf = (n: Network, id: string) => n.stations.find((s) => s.station_id === id)!;
const riskCounts = (n: Network) => {
  const count = { high: 0, medium: 0, low: 0, none: 0 };
  for (const s of n.stations) count[s.risk_level ?? 'none'] += 1;
  return count;
};

/** A template as a pattern: {station} an ID, {fuel} a name, {hours} whole hours; the rest literal. */
function patternOf(template: string): RegExp {
  const escaped = template.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(
    `^${escaped
      .replace('\\{station\\}', '(?<station>ST\\d{3})')
      .replace('\\{fuel\\}', '(?<fuel>[A-Za-z0-9 ]+?)')
      .replace('\\{hours\\}', '(?<hours>\\d+)')}$`,
  );
}

const HIGH_RISK = (['TPL-RISK-H', 'TPL-RISK-H1', 'TPL-RISK-H0', 'TPL-RISK-HE'] as const).map(
  (id) => [id, patternOf(TEMPLATES[id])] as const,
);

/** TC-AI-04b: each alert sentence is a high-risk template filled with the alert's own data only. */
function expectGrounded(n: Network): void {
  for (const a of n.alerts) {
    const match = HIGH_RISK.map(([id, re]) => [id, re.exec(a.reason)] as const).find(([, m]) => m);
    expect(match, a.reason).toBeDefined();
    const [id, m] = match!;
    expect(m!.groups!.station).toBe(a.station_id);
    expect(n.stations.some((s) => s.station_id === m!.groups!.station)).toBe(true);
    expect(m!.groups!.fuel).toBe(FUEL_NAMES[a.fuel_type_id]);
    const tank = stationOf(n, a.station_id).tanks.find((t) => t.fuel_type_id === a.fuel_type_id)!;
    expect(tank.risk_level).toBe('high');
    expect(tank.hours_to_stockout).toBe(a.hours_to_stockout);
    const whole = Math.floor(a.hours_to_stockout);
    if (id === 'TPL-RISK-H') expect(Number(m!.groups!.hours)).toBe(whole);
    if (id === 'TPL-RISK-H1') expect(whole).toBe(1);
    if (id === 'TPL-RISK-H0') expect(whole).toBe(0);
    if (id === 'TPL-RISK-HE') expect(tank.current_level_l).toBe(0);
    expect(a.reason.split(/\s+/).length).toBeLessThan(25);
  }
  for (const d of n.data_unavailable)
    for (const name of d.reason.matchAll(/No (.+?) (tank level|forecast)/gi))
      if (name[1] !== 'tank level')
        expect(Object.values(FUEL_NAMES).map((f) => f.toLowerCase())).toContain(
          name[1]!.toLowerCase(),
        );
}

async function setLevel(station: string, fuel: string, level: number | null): Promise<void> {
  await suite.db.query(
    `UPDATE tank SET current_level_l = $3,
        level_updated_at = CASE WHEN $3::int IS NULL THEN NULL ELSE '2026-11-02T07:00:00Z'::timestamptz END
      WHERE station_id = $1 AND fuel_type_id = $2`,
    [station, fuel, level],
  );
}

describe('API-09 access (decision table)', () => {
  it('no session → 401 ERR-AUTH-05', async () => {
    const res = await suite.http().get(URL);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('ERR-AUTH-05');
  });

  it.each(['dispatcher', 'admin'] as const)('%s → 403 ERR-AUTH-04', async (role) => {
    const res = await get({}, role);
    expect(res.status).toBe(403);
    expect(res.body.error).toEqual({ code: 'ERR-AUTH-04', message: formatMessage('ERR-AUTH-04') });
  });

  it.each(['2026-13-01', '03-11-2026', 'tomorrow', '2026-02-30'])(
    'day=%s → 400 ERR-VAL-02 naming day',
    async (day) => {
      const res = await get({ day });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({ code: 'ERR-VAL-02', field: 'day' });
    },
  );
});

describe('API-09 on the seed (03 Nov 2026)', () => {
  it('defaults to the reference date + 1 with the day KPIs: 5 of 6 tankers, the stock, no plan yet', async () => {
    const n = await networkOf();
    expect(n.delivery_day).toBe('2026-11-03');
    expect(n.as_of).toBe('2026-11-02T07:00:00.000Z');
    expect(n.kpis).toEqual({
      high_risk_stations: 3,
      tankers_available: 5,
      tankers_total: 6,
      warehouse_stock: [
        { warehouse_id: 'WH-NOR', fuel_type_id: 'P95', stock_l: 260000 },
        { warehouse_id: 'WH-NOR', fuel_type_id: 'DIESEL', stock_l: 380000 },
        { warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: 320000 },
        { warehouse_id: 'WH-RIV', fuel_type_id: 'DIESEL', stock_l: 480000 },
        { warehouse_id: 'WH-SUD', fuel_type_id: 'P95', stock_l: 17700 },
        { warehouse_id: 'WH-SUD', fuel_type_id: 'DIESEL', stock_l: 350000 },
      ],
      plan_status: null,
    });
    expect(n.warehouses.map((w) => w.warehouse_id)).toEqual(['WH-NOR', 'WH-RIV', 'WH-SUD']);
  });

  it('3 high, 5 medium, 11 low and 1 without data (ST017, "No tank level")', async () => {
    const n = await networkOf();
    expect(n.stations).toHaveLength(20);
    expect(riskCounts(n)).toEqual({ high: 3, medium: 5, low: 11, none: 1 });
    expect(n.data_unavailable).toEqual([
      { station_id: 'ST017', code: 'ERR-DATA-01', reason: 'No tank level' },
    ]);
    expect(stationOf(n, 'ST017')).toMatchObject({ risk_level: null, data_available: false });
  });

  it('TC-AI-04b: alerts only for high-risk tanks, shortest time first, with grounded TPL-RISK-H sentences', async () => {
    const n = await networkOf();
    expect(n.alerts).toEqual([
      {
        station_id: 'ST014',
        fuel_type_id: 'DIESEL',
        hours_to_stockout: 14.4,
        reason: 'ST014 is high risk: current Diesel stock covers 14 hours of forecast demand.',
      },
      {
        station_id: 'ST005',
        fuel_type_id: 'P95',
        hours_to_stockout: 17.3,
        reason: 'ST005 is high risk: current Petrol 95 stock covers 17 hours of forecast demand.',
      },
      {
        station_id: 'ST019',
        fuel_type_id: 'DIESEL',
        hours_to_stockout: 17.4,
        reason: 'ST019 is high risk: current Diesel stock covers 17 hours of forecast demand.',
      },
    ]);
    const highTanks = n.stations.flatMap((s) => s.tanks.filter((t) => t.risk_level === 'high'));
    expect(highTanks).toHaveLength(n.alerts.length);
    expectGrounded(n);
  });

  it('ST014 as in the SDD example: Diesel high, Petrol 95 low', async () => {
    const n = await networkOf();
    expect(stationOf(n, 'ST014')).toEqual({
      station_id: 'ST014',
      name: 'Harbor Road',
      latitude: 36.8,
      longitude: 10.18,
      serving_warehouse_id: 'WH-RIV',
      risk_level: 'high',
      data_available: true,
      tanks: [
        {
          fuel_type_id: 'P95',
          current_level_l: 2154,
          capacity_l: 18000,
          level_pct: 12,
          safety_stock_l: 3000,
          risk_level: 'low',
          // The one tank whose forecast comes from the model (fc-auto-1.0.0); the formula gives 83.4.
          hours_to_stockout: 79.1,
        },
        {
          fuel_type_id: 'DIESEL',
          current_level_l: 423,
          capacity_l: 20000,
          level_pct: 2,
          safety_stock_l: 3500,
          risk_level: 'high',
          hours_to_stockout: 14.4,
        },
      ],
    });
  });

  it('levels, capacities and safety stocks equal the database; % = level ÷ capacity rounded (FR-16)', async () => {
    const n = await networkOf();
    const { rows } = await suite.db.query<{
      station_id: string;
      fuel_type_id: string;
      current_level_l: number | null;
      capacity_l: number;
      safety_stock_l: number;
    }>(
      `SELECT t.station_id, t.fuel_type_id, t.current_level_l, t.capacity_l, t.safety_stock_l
         FROM tank t JOIN station s USING (station_id) WHERE s.status = 'active'`,
    );
    expect(rows).toHaveLength(40);
    for (const r of rows) {
      const t = stationOf(n, r.station_id).tanks.find((x) => x.fuel_type_id === r.fuel_type_id)!;
      expect(t).toMatchObject({
        current_level_l: r.current_level_l,
        capacity_l: r.capacity_l,
        safety_stock_l: r.safety_stock_l,
        level_pct:
          r.current_level_l === null ? null : Math.round((r.current_level_l / r.capacity_l) * 100),
      });
    }
  });

  it('the station risk is the highest of its tanks (FR-47)', async () => {
    const n = await networkOf();
    const order = { high: 0, medium: 1, low: 2 } as const;
    for (const s of n.stations.filter((x) => x.data_available)) {
      const levels = s.tanks.map((t) => t.risk_level!).sort((a, b) => order[a] - order[b]);
      expect(s.risk_level, s.station_id).toBe(levels[0]);
    }
  });
});

describe('API-09 day: resources and plan of that day only', () => {
  it('a day without resources or plan: 0 of the 6 active tankers, no stock, plan null; risks unchanged', async () => {
    const today = await networkOf();
    const n = await networkOf({ day: '2026-11-10' });
    expect(n.delivery_day).toBe('2026-11-10');
    expect(n.kpis).toEqual({
      high_risk_stations: 3,
      tankers_available: 0,
      tankers_total: 6,
      warehouse_stock: [],
      plan_status: null,
    });
    expect(n.stations).toEqual(today.stations);
    expect(n.alerts).toEqual(today.alerts);
    expect(n.as_of).toBe(today.as_of);
  });

  it('a decided past day: its latest version and the status of its current plan', async () => {
    const n = await networkOf({ day: '2026-11-01' });
    expect(n.kpis.tankers_available).toBe(6);
    expect(n.kpis.plan_status).toBe('decided');
  });

  it('only the current plan counts: a newer plan that is not current is ignored', async () => {
    await insertDraftPlan(suite.db);
    await suite.db.query(
      `INSERT INTO plan (delivery_day, kind, resource_version_id, data_version, model_versions, status,
          is_current, total_km, total_minutes, total_litres, created_by)
        SELECT delivery_day, 'edited', resource_version_id, data_version, model_versions, 'edited', false,
          total_km, total_minutes, total_litres, created_by
          FROM plan WHERE plan_id = '${DRAFT_PLAN_ID}'`,
    );
    expect((await networkOf({ day: '2026-11-03' })).kpis.plan_status).toBe('draft');
  });

  it('the latest resource version of the day is used (FR-12)', async () => {
    const dispatcher = await suite.loginAs('dispatcher');
    const save = (stock: number, tankers: { tanker_id: string; available: boolean }[]) =>
      suite
        .http()
        .put('/api/v1/resources/2026-11-20')
        .set('Cookie', dispatcher)
        .set(CSRF_HEADER, CSRF_VALUE)
        .send({
          tankers,
          drivers: [],
          stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: stock }],
        });
    expect((await save(111000, [{ tanker_id: 'T-01', available: true }])).status).toBe(200);
    const second = await save(222000, [
      { tanker_id: 'T-01', available: true },
      { tanker_id: 'T-02', available: true },
    ]);
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    const n = await networkOf({ day: '2026-11-20' });
    expect(n.kpis).toMatchObject({ tankers_available: 2, tankers_total: 6, plan_status: null });
    // API-07 saves the full stock set: the rows not sent are 0.
    expect(
      n.kpis.warehouse_stock.find((w) => w.warehouse_id === 'WH-RIV' && w.fuel_type_id === 'P95'),
    ).toEqual({ warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: 222000 });
  });
});

describe('API-09 missing data never hides a danger', () => {
  it('one level unknown: the known high risk and its alert stay; the station is listed with the fuel', async () => {
    await setLevel('ST005', 'DIESEL', null);
    try {
      const n = await networkOf();
      expect(stationOf(n, 'ST005')).toMatchObject({ risk_level: 'high', data_available: true });
      expect(stationOf(n, 'ST005').tanks[1]).toMatchObject({
        fuel_type_id: 'DIESEL',
        current_level_l: null,
        level_pct: null,
        risk_level: null,
        hours_to_stockout: null,
      });
      expect(n.alerts.map((a) => a.station_id)).toEqual(['ST014', 'ST005', 'ST019']);
      expect(n.kpis.high_risk_stations).toBe(3);
      expect(n.data_unavailable).toEqual([
        { station_id: 'ST005', code: 'ERR-DATA-01', reason: 'No Diesel tank level' },
        { station_id: 'ST017', code: 'ERR-DATA-01', reason: 'No tank level' },
      ]);
      expectGrounded(n);
    } finally {
      await setLevel('ST005', 'DIESEL', 3147);
    }
  });

  it('an inactive station never appears: not on the map, in the alerts or in the KPIs', async () => {
    await suite.db.query(
      "UPDATE station SET status = 'inactive' WHERE station_id IN ('ST019', 'ST017')",
    );
    try {
      const n = await networkOf();
      expect(n.stations.map((s) => s.station_id)).not.toContain('ST019');
      expect(n.stations).toHaveLength(18);
      expect(n.alerts.map((a) => a.station_id)).toEqual(['ST014', 'ST005']);
      expect(n.data_unavailable).toEqual([]);
      expect(n.kpis.high_risk_stations).toBe(2);
    } finally {
      await suite.db.query(
        "UPDATE station SET status = 'active' WHERE station_id IN ('ST019', 'ST017')",
      );
    }
  });
});

describe('TC-AI-04b: API-09 the TPL-RISK-H sentences in every case', () => {
  async function alertOf(level: number) {
    await setLevel('ST014', 'DIESEL', level);
    const n = await networkOf();
    expectGrounded(n);
    return n.alerts.find((a) => a.station_id === 'ST014')!;
  }

  it('an empty tank, less than 1 hour and 1 hour (singular)', async () => {
    const forecast = await suite
      .http()
      .get('/api/v1/forecasts')
      .query({ station: 'ST014', fuel: 'DIESEL' })
      .set('Cookie', await suite.loginAs('manager'));
    const day1 = (forecast.body as { daily: { litres: number }[] }).daily[0]!.litres;
    try {
      expect(await alertOf(0)).toEqual({
        station_id: 'ST014',
        fuel_type_id: 'DIESEL',
        hours_to_stockout: 0,
        reason: 'ST014 is high risk: the Diesel tank is empty.',
      });
      expect((await alertOf(1)).reason).toBe(
        'ST014 is high risk: current Diesel stock covers less than 1 hour of forecast demand.',
      );
      const oneAndAHalf = await alertOf(Math.ceil((day1 * 1.5) / 24));
      expect(Math.floor(oneAndAHalf.hours_to_stockout)).toBe(1);
      expect(oneAndAHalf.reason).toBe(
        'ST014 is high risk: current Diesel stock covers 1 hour of forecast demand.',
      );
      const first = (await networkOf()).alerts[0]!;
      expect(first.station_id).toBe('ST014');
    } finally {
      await setLevel('ST014', 'DIESEL', 423);
    }
  });
});

describe('API-09 agrees with the mock fixture (shape and meaning)', () => {
  it('same stations, tanks, levels, risk levels, alerts, data unavailable and resources', async () => {
    const api = await networkOf();
    const mock = Network.parse(rawFixtures.network);
    const meaning = (n: Network) => ({
      delivery_day: n.delivery_day,
      stations: [...n.stations]
        .sort((a, b) => a.station_id.localeCompare(b.station_id))
        .map((s) => ({
          ...s,
          tanks: s.tanks.map(({ hours_to_stockout: _h, ...t }) => t),
        })),
      warehouses: n.warehouses,
      alerts: n.alerts.map((a) => [a.station_id, a.fuel_type_id]),
      data_unavailable: n.data_unavailable,
      kpis: { ...n.kpis, plan_status: undefined },
    });
    expect(meaning(api)).toEqual(meaning(mock));
    expect(Date.parse(api.as_of)).toBe(Date.parse(mock.as_of));
    // The draft was added above (insertDraftPlan); the fixture has no plan until the planner makes it.
    expect([api.kpis.plan_status, mock.kpis.plan_status]).toEqual(['draft', null]);
  });
});

describe('API-09 when no forecast can be made', () => {
  it('no usable Diesel sales: Petrol 95 risks stay, every station names the Diesel forecast', async () => {
    await suite.db.query("DELETE FROM sales_history WHERE fuel_type_id = 'DIESEL'");
    const n = await networkOf();
    expect(stationOf(n, 'ST005')).toMatchObject({ risk_level: 'high', data_available: true });
    expect(stationOf(n, 'ST014')).toMatchObject({ risk_level: 'low', data_available: true });
    expect(stationOf(n, 'ST014').tanks[1]).toMatchObject({
      current_level_l: 423,
      risk_level: null,
      hours_to_stockout: null,
    });
    expect(n.alerts.map((a) => [a.station_id, a.fuel_type_id])).toEqual([['ST005', 'P95']]);
    expect(n.data_unavailable).toHaveLength(20);
    expect(n.data_unavailable.find((d) => d.station_id === 'ST014')!.reason).toBe(
      'No Diesel forecast',
    );
    expect(n.data_unavailable.find((d) => d.station_id === 'ST017')!.reason).toBe('No tank level');
    expectGrounded(n);
  });

  it('no sales at all: the day after today in Tunis, no risk anywhere, every station says why', async () => {
    await suite.db.query('DELETE FROM sales_history');
    const tomorrow = () => {
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tunis' }).format(
        new Date(),
      );
      return new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    };
    const before = tomorrow();
    const n = await networkOf();
    expect([before, tomorrow()]).toContain(n.delivery_day);
    expect(n.stations.every((s) => s.risk_level === null && !s.data_available)).toBe(true);
    expect(n.alerts).toEqual([]);
    expect(n.kpis.high_risk_stations).toBe(0);
    expect(n.data_unavailable).toHaveLength(20);
    expect(n.data_unavailable.find((d) => d.station_id === 'ST014')!.reason).toBe('No forecast');
    expect(n.data_unavailable.find((d) => d.station_id === 'ST017')!.reason).toBe('No tank level');
  });
});
