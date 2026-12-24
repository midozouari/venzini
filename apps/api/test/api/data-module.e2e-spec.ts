// P2-T7 DataModule (SDD 5.2.2, 5.3.1, 5.6.6, ALG-09, TBL-26) against a seeded test schema, read as
// venzini_app through the real Nest module: repository reads, the three simulated providers, missing
// data as documented values (ERR-DATA-01, ERR-AI-02, no event, ERR-DATA-02), the distance cache and the
// ALG-09 rebuild compared with the seeded distance_entry rows.
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  type DistanceProvider,
  type EventsProvider,
  Reference,
  Station,
  type WeatherProvider,
  WeatherDay,
} from '@venzini/contracts';
import { buildDataset, type Dataset } from '@venzini/sample-data/dataset';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seed } from '../../prisma/seed-core';
import { PrismaService } from '../../src/core/prisma/prisma.service';
import {
  DISTANCE_PROVIDER,
  DataModule,
  EVENTS_PROVIDER,
  WEATHER_PROVIDER,
} from '../../src/data/data.module';
import { DistanceMatrixService } from '../../src/data/distance-matrix.service';
import { haversineKm } from '@venzini/contracts';
import { NEW_ROAD_WINDING } from '../../src/data/engine/road-network';
import { ReferenceDataRepository } from '../../src/data/reference-data.repository';
import { createTestApp, TestSchema } from '../support/test-app';

const schema = new TestSchema();
let app: NestExpressApplication;
let owner: Client;
let data: Dataset;
let repo: ReferenceDataRepository;
let weather: WeatherProvider;
let events: EventsProvider;
let distance: DistanceProvider;
let matrix: DistanceMatrixService;
let prisma: PrismaService;

const ALL_POINTS = () => [
  ...data.warehouse.map((w) => w.warehouse_id),
  ...data.station.map((s) => s.station_id),
];

/** distance_entry as stored, in a comparable form. */
async function storedDistances(): Promise<string[]> {
  const { rows } = await owner.query<{ f: string; t: string; km: string; minutes: number }>(
    `SELECT from_point_id AS f, to_point_id AS t, km::text AS km, minutes
       FROM distance_entry ORDER BY 1, 2`,
  );
  return rows.map((r) => `${r.f}>${r.t}:${Number(r.km)}:${r.minutes}`);
}
const seededDistances = () =>
  data.distance_entry.map((r) => `${r.from_point_id}>${r.to_point_id}:${r.km}:${r.minutes}`).sort();

beforeAll(async () => {
  await schema.create();
  await seed({ connectionString: schema.ownerUrl, demoPassword: 'test-demo-password' });
  data = buildDataset().dataset;
  owner = new Client({ connectionString: schema.ownerUrl });
  await owner.connect();
  app = await createTestApp({ schema });
  const data_ = app.select(DataModule);
  repo = data_.get(ReferenceDataRepository);
  matrix = data_.get(DistanceMatrixService);
  weather = data_.get<symbol, WeatherProvider>(WEATHER_PROVIDER);
  events = data_.get<symbol, EventsProvider>(EVENTS_PROVIDER);
  distance = data_.get<symbol, DistanceProvider>(DISTANCE_PROVIDER);
  prisma = app.get(PrismaService);
}, 120_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await schema.drop();
});

describe('ReferenceDataRepository: network', () => {
  it('reads the 20 stations with their tanks, matching the Station contract', async () => {
    const stations = await repo.stations();
    expect(stations.map((s) => s.station_id)).toEqual(data.station.map((s) => s.station_id).sort());
    for (const s of stations) expect(Station.parse(s)).toEqual(s);
    const st014 = stations.find((s) => s.station_id === 'ST014')!;
    expect(st014.tanks.map((t) => t.fuel_type_id)).toEqual(['P95', 'DIESEL']);
    expect(st014.window_open).toMatch(/^\d{2}:\d{2}$/);
    expect(await repo.station('ST014')).toEqual(st014);
    expect(await repo.station('ST999')).toBeNull();
  });

  it('gives ST017 tanks without level and lists it as data unavailable (ERR-DATA-01), no crash', async () => {
    const tanks = (await repo.tanks()).filter((t) => t.station_id === 'ST017');
    expect(tanks.length).toBeGreaterThan(0);
    expect(tanks.every((t) => t.current_level_l === null && t.level_updated_at === null)).toBe(
      true,
    );
    expect(await repo.dataUnavailable()).toEqual([
      { station_id: 'ST017', code: 'ERR-DATA-01', reason: 'No tank level' },
    ]);
  });

  it('reads warehouses, tankers with their compartments, and drivers', async () => {
    expect((await repo.warehouses()).map((w) => w.warehouse_id)).toEqual([
      'WH-NOR',
      'WH-RIV',
      'WH-SUD',
    ]);
    const tankers = await repo.tankers();
    expect(tankers).toHaveLength(6);
    for (const t of tankers) {
      expect(t.compartments.reduce((a, b) => a + b, 0)).toBe(t.capacity_l);
      expect(typeof t.consumption_l_per_km).toBe('number');
    }
    expect((await repo.drivers()).map((d) => d.driver_id)).toEqual(
      data.driver.map((d) => d.driver_id).sort(),
    );
  });

  it('gives the reference lists of API-P1', async () => {
    const reference = await repo.reference();
    expect(Reference.parse(reference)).toEqual(reference);
    expect(reference.fuel_types.map((f) => f.fuel_type_id)).toEqual(['P95', 'DIESEL']);
    expect(reference.regions).toEqual(['Tunis Centre', 'Tunis North', 'Tunis South']);
    expect(reference.warehouses).toHaveLength(3);
  });
});

describe('ReferenceDataRepository: history, calendar and parameters', () => {
  it('reads the sales of one tank by period, leaving days without data out', async () => {
    const expected = data.sales_history
      .filter(
        (r) =>
          r.station_id === 'ST001' &&
          r.fuel_type_id === 'DIESEL' &&
          r.sale_date >= '2026-01-01' &&
          r.sale_date <= '2026-06-30',
      )
      .map((r) => ({ date: r.sale_date, litres: r.litres_sold }));
    const got = await repo.salesHistory('ST001', 'DIESEL', '2026-01-01', '2026-06-30');
    expect(got).toEqual(expected);
    expect(got.length).toBeLessThanOrEqual(181);
    expect(await repo.salesHistory('ST999', 'DIESEL', '2026-01-01', '2026-06-30')).toEqual([]);
  });

  it('gives the latest sales date as the default reference date (P5-T1)', async () => {
    const latest = data.sales_history.reduce(
      (max, r) => (r.sale_date > max ? r.sale_date : max),
      '',
    );
    expect(latest).toBe('2026-11-02');
    expect(await repo.latestSalesDate()).toBe(latest);
  });

  it('reads the sales of one fuel at the given stations in one query, by station then date (FR-83, API-19)', async () => {
    const ids = ['ST001', 'ST020', 'ST999'];
    const got = await repo.fuelSales('P95', ids, '2026-10-06', '2026-11-02');
    const expected = data.sales_history
      .filter(
        (r) =>
          ids.includes(r.station_id) &&
          r.fuel_type_id === 'P95' &&
          r.sale_date >= '2026-10-06' &&
          r.sale_date <= '2026-11-02',
      )
      .map((r) => ({ station_id: r.station_id, date: r.sale_date, litres: r.litres_sold }))
      .sort((x, y) => x.station_id.localeCompare(y.station_id) || x.date.localeCompare(y.date));
    expect(got).toEqual(expected);
    expect(new Set(got.map((r) => r.station_id))).toEqual(new Set(['ST001', 'ST020']));
    expect(await repo.fuelSales('P95', [], '2026-10-06', '2026-11-02')).toEqual([]);
  });

  it('gives each calendar day once, although it is stored once per region', async () => {
    const expected = [
      ...new Map(
        data.external_factor
          .filter((r) => r.kind === 'calendar' && r.factor_date.startsWith('2026'))
          .map((r) => [r.factor_date, { date: r.factor_date, ...(r.value as object) }]),
      ).values(),
    ];
    const got = await repo.calendar('2026-01-01', '2026-12-31');
    expect(got).toEqual(expected);
    expect(got.some((d) => d.holiday)).toBe(true);
  });

  it('gives the parameter value in force at a time (TBL-26), and "not available" otherwise', async () => {
    const seeded = data.parameter.find((p) => p.key === 'fuel_price_usd_per_l')!;
    expect(await repo.parameter('fuel_price_usd_per_l', new Date('2026-11-03T06:00:00Z'))).toEqual({
      key: 'fuel_price_usd_per_l',
      available: true,
      value: seeded.value,
      unit: 'USD/L',
      valid_from: '2026-01-01T00:00:00.000Z',
    });
    await owner.query(
      `INSERT INTO parameter (key, valid_from, value, unit) VALUES ('fuel_price_usd_per_l', '2026-12-01T00:00:00Z', 2.0500, 'USD/L')`,
    );
    const [before, from, early, unknown] = await Promise.all([
      repo.parameter('fuel_price_usd_per_l', new Date('2026-11-30T23:59:59Z')),
      repo.parameter('fuel_price_usd_per_l', new Date('2026-12-01T00:00:00Z')),
      repo.parameter('fuel_price_usd_per_l', new Date('2025-06-01T00:00:00Z')),
      repo.parameter('no_such_key', new Date('2026-11-03T00:00:00Z')),
    ]);
    expect(before).toMatchObject({ value: seeded.value });
    expect(from).toMatchObject({ value: 2.05, valid_from: '2026-12-01T00:00:00.000Z' });
    expect(early).toEqual({ key: 'fuel_price_usd_per_l', available: false });
    expect(unknown).toEqual({ key: 'no_such_key', available: false });
    const many = await repo.parameters(
      ['unloading_base_min', 'unloading_min_per_1000l'],
      new Date('2026-11-03T00:00:00Z'),
    );
    expect(many.map((p) => p.key)).toEqual(['unloading_base_min', 'unloading_min_per_1000l']);
    expect(many.every((p) => p.available)).toBe(true);
  });
});

describe('IF-WEATHER and IF-EVENTS (simulated adapters)', () => {
  it('gives one entry per day, with the stored weather', async () => {
    const days = await weather.daily('Tunis North', '2026-11-03', '2026-11-09');
    expect(days.map((d) => d.date)).toEqual([
      '2026-11-03',
      '2026-11-04',
      '2026-11-05',
      '2026-11-06',
      '2026-11-07',
      '2026-11-08',
      '2026-11-09',
    ]);
    for (const d of days) expect(WeatherDay.parse(d)).toEqual(d);
    const stored = data.external_factor.find(
      (r) => r.kind === 'weather' && r.area === 'Tunis North' && r.factor_date === '2026-11-03',
    )!;
    expect(days[0]).toEqual({ date: '2026-11-03', available: true, ...(stored.value as object) });
  });

  it('marks a day without weather as not available (ERR-AI-02), not an error', async () => {
    const stored = new Set(
      data.external_factor
        .filter((r) => r.kind === 'weather' && r.area === 'Tunis South')
        .map((r) => r.factor_date),
    );
    const sales = data.sales_history.map((r) => r.sale_date);
    const gap = [...new Set(sales)].sort().find((d) => !stored.has(d))!;
    expect(gap).toBeDefined();
    expect(await weather.daily('Tunis South', gap, gap)).toEqual([
      { date: gap, available: false, code: 'ERR-AI-02', input: 'weather' },
    ]);
  });

  it('gives a region without weather "not available" for every day', async () => {
    const days = await weather.daily('Sfax', '2026-11-01', '2026-11-03');
    expect(days).toEqual(
      ['2026-11-01', '2026-11-02', '2026-11-03'].map((date) => ({
        date,
        available: false,
        code: 'ERR-AI-02',
        input: 'weather',
      })),
    );
    expect(await weather.daily('Tunis North', '2026-11-03', '2026-11-02')).toEqual([]);
  });

  it('lists the stored events, and nothing for a day or region without event', async () => {
    const stored = data.external_factor.filter(
      (r) => r.kind === 'event' && r.area === 'Tunis Centre' && r.factor_date.startsWith('2026-10'),
    );
    const got = await events.events('Tunis Centre', '2026-10-01', '2026-10-31');
    expect(got).toEqual(stored.map((r) => ({ date: r.factor_date, ...(r.value as object) })));
    expect(await events.events('Sfax', '2026-10-01', '2026-10-31')).toEqual([]);
  });
});

describe('IF-DIST and ALG-09 (distance matrix)', () => {
  it('gives all 506 pairs of the 23 points from the seeded rows', async () => {
    const m = await distance.matrix(ALL_POINTS());
    expect(m.points).toHaveLength(23);
    expect(m.pairs).toHaveLength(506);
    expect(m.missing).toEqual([]);
    expect(m.pairs.map((p) => `${p.from}>${p.to}:${p.km}:${p.minutes}`).sort()).toEqual(
      seededDistances(),
    );
  });

  it('keeps the matrix in memory until it is invalidated', async () => {
    await distance.matrix(['ST001', 'ST002']);
    await owner.query(
      `DELETE FROM distance_entry WHERE from_point_id = 'ST020' OR to_point_id = 'ST020'`,
    );
    expect((await distance.matrix(ALL_POINTS())).missing).toEqual([]);
    matrix.invalidate();
    const m = await distance.matrix(ALL_POINTS());
    // A station without distances is left out with ERR-DATA-02, and only that station.
    expect(m.missing).toEqual([{ point_id: 'ST020', code: 'ERR-DATA-02' }]);
    expect(m.pairs).toHaveLength(22 * 21);
  });

  it('rebuilds exactly the seeded 506 rows from the road network, and clears the cache', async () => {
    const result = await matrix.rebuild();
    // The seeded serving warehouses already follow BR-17, so none changes.
    expect(result).toEqual({ rows: 506, unreachable: [], serving: [] });
    expect(await storedDistances()).toEqual(seededDistances());
    expect((await distance.matrix(ALL_POINTS())).missing).toEqual([]);
  });

  it('links a new station by 3 roads, and a move changes its distances', async () => {
    await owner.query(
      `INSERT INTO station (station_id, name, latitude, longitude, region, window_open, window_close, source)
       VALUES ('ST021', 'Test Station', 36.95, 10.4, 'Tunis North', '06:00', '18:00', 'simulated')`,
    );
    expect(await matrix.rebuild()).toMatchObject({ rows: 24 * 23, unreachable: [] });
    const first = await distance.matrix([...ALL_POINTS(), 'ST021']);
    expect(first.missing).toEqual([]);
    expect(first.pairs).toHaveLength(552);
    // Its nearest point is joined by a direct road of straight line × 1.275.
    const points = [
      ...data.warehouse.map((w) => ({ id: w.warehouse_id, lat: w.latitude, lon: w.longitude })),
      ...data.station.map((s) => ({ id: s.station_id, lat: s.latitude, lon: s.longitude })),
    ];
    const here = { id: 'ST021', lat: 36.95, lon: 10.4 };
    const nearest = [...points].sort((p, q) => haversineKm(here, p) - haversineKm(here, q))[0]!;
    const direct = first.pairs.find((p) => p.from === 'ST021' && p.to === nearest.id)!;
    expect(direct.km).toBe(Math.round(haversineKm(here, nearest) * NEW_ROAD_WINDING * 100) / 100);

    await owner.query(
      `UPDATE station SET latitude = 36.75, longitude = 10.15 WHERE station_id = 'ST021'`,
    );
    await matrix.rebuild();
    const moved = await distance.matrix([...ALL_POINTS(), 'ST021']);
    const was = new Map(first.pairs.map((p) => [`${p.from}>${p.to}`, p.km]));
    expect(
      moved.pairs.filter((p) => p.from === 'ST021').every((p) => was.get(`ST021>${p.to}`) !== p.km),
    ).toBe(true);

    await owner.query(`DELETE FROM station WHERE station_id = 'ST021'`);
    await matrix.rebuild();
    expect(await storedDistances()).toEqual(seededDistances());
  });

  it('joins a caller transaction: a rolled-back rebuild leaves the rows unchanged', async () => {
    await owner.query(`DELETE FROM distance_entry WHERE from_point_id = 'ST001'`);
    const before = await storedDistances();
    await expect(
      prisma.$transaction(async (tx) => {
        await matrix.rebuild(tx);
        throw new Error('station save failed');
      }),
    ).rejects.toThrow('station save failed');
    expect(await storedDistances()).toEqual(before);
    await matrix.rebuild();
    expect(await storedDistances()).toEqual(seededDistances());
  });
});
