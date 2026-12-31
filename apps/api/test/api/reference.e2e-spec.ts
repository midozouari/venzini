// P3-T8 API-P1 Reference through HTTP, the real Nest app and PostgreSQL (SDD 5.6.3; ENDPOINT_ACCESS):
// - decision table: no session → 401; manager, dispatcher, admin → 200 with the same body;
// - gray box: the values are the seeded fuel types, warehouses and regions, in a stable order; a station
//   added through API-05 in a new region appears in the list, and so do the regions of inactive stations;
//   only the fields selectors need leave the API;
// - contract: the body parses against the strict contracts schema and is documented in Swagger.
import type { NestExpressApplication } from '@nestjs/platform-express';
import { compareText, formatMessage, Reference, WarehousePoint } from '@venzini/contracts';
import { buildDataset } from '@venzini/sample-data/dataset';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { seed } from '../../prisma/seed-core';
import { DEMO_PASSWORD } from '../support/accounts';
import { createTestApp, resetRateLimits, TestSchema } from '../support/test-app';

const REFERENCE = '/api/v1/reference';
const CSRF = { 'X-Requested-With': 'venzini' };

const schema = new TestSchema();
const data = buildDataset().dataset;
let app: NestExpressApplication;
const cookies = new Map<string, string>();

beforeAll(async () => {
  await schema.create();
  await seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD });
  app = await createTestApp({ schema });
}, 120_000);

afterAll(async () => {
  await app?.close();
  await schema.drop();
});

beforeEach(() => resetRateLimits(app));

const http = () => request(app.getHttpServer());

async function loginAs(login: string): Promise<string> {
  const known = cookies.get(login);
  if (known) return known;
  const res = await http()
    .post('/api/v1/auth/login')
    .set(CSRF)
    .send({ login, password: DEMO_PASSWORD });
  expect(res.status, `login ${login}`).toBe(200);
  const cookie = (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
  cookies.set(login, cookie);
  return cookie;
}

const reference = async (login = 'karim.b') =>
  http()
    .get(REFERENCE)
    .set('Cookie', await loginAs(login));

/** A station in a region of its own, created through API-05. */
async function createStation(id: string, region: string) {
  const res = await http()
    .post('/api/v1/stations')
    .set(CSRF)
    .set('Cookie', await loginAs('nadia.a'))
    .send({
      station_id: id,
      name: 'Reference Test',
      latitude: 36.9,
      longitude: 10.15,
      region,
      window_open: '06:00',
      window_close: '18:00',
      tanks: [
        { fuel_type_id: 'P95', capacity_l: 30000, safety_stock_l: 6000, current_level_l: 9000 },
      ],
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
}

/** The contract with no extra key allowed anywhere: proves nothing beyond it leaves the API. */
const StrictReference = z.strictObject({
  fuel_types: z.array(
    z.strictObject({
      fuel_type_id: z.string(),
      name: z.string(),
      display_order: z.number().int(),
    }),
  ),
  warehouses: z.array(WarehousePoint.strict()),
  regions: z.array(z.string()),
});

describe('Decision table: role × GET /reference', () => {
  it('no session → 401 ERR-AUTH-05', async () => {
    const res = await http().get(REFERENCE);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      error: { code: 'ERR-AUTH-05', message: formatMessage('ERR-AUTH-05') },
    });
  });

  it('manager, dispatcher and admin → 200 with the same body', async () => {
    const bodies = [];
    for (const login of ['sara.m', 'karim.b', 'nadia.a']) {
      const res = await reference(login);
      expect(res.status, login).toBe(200);
      bodies.push(res.body);
    }
    expect(bodies[1]).toEqual(bodies[0]);
    expect(bodies[2]).toEqual(bodies[0]);
  });
});

describe('Gray box: the seeded values, in a stable order', () => {
  it('fuel types by display order, active warehouses by ID, regions A to Z', async () => {
    const { body } = await reference();
    expect(body.fuel_types).toEqual(
      [...data.fuel_type]
        .sort((a, b) => a.display_order - b.display_order)
        .map(({ fuel_type_id, name, display_order }) => ({ fuel_type_id, name, display_order })),
    );
    expect(body.fuel_types.map((f: { fuel_type_id: string }) => f.fuel_type_id)).toEqual([
      'P95',
      'DIESEL',
    ]);
    expect(body.warehouses).toEqual(
      [...data.warehouse]
        .sort((a, b) => (a.warehouse_id < b.warehouse_id ? -1 : 1))
        .map(({ warehouse_id, name, latitude, longitude }) => ({
          warehouse_id,
          name,
          latitude,
          longitude,
        })),
    );
    expect(body.warehouses.map((w: { warehouse_id: string }) => w.warehouse_id)).toEqual([
      'WH-NOR',
      'WH-RIV',
      'WH-SUD',
    ]);
    expect(body.regions).toEqual([...new Set(data.station.map((s) => s.region))].sort(compareText));
    expect(body.regions).toEqual(['Tunis Centre', 'Tunis North', 'Tunis South']);
  });

  it('two calls give the same body in the same order', async () => {
    const first = await reference();
    const second = await reference();
    expect(JSON.stringify(second.body)).toBe(JSON.stringify(first.body));
  });

  it('a station added through API-05 in a new region adds that region, still sorted', async () => {
    await createStation('REF-01', 'Ariana Ouest');
    const { body } = await reference();
    expect(body.regions).toEqual(['Ariana Ouest', 'Tunis Centre', 'Tunis North', 'Tunis South']);
  });

  it('the region of a deactivated station stays in the list (to edit or reactivate it)', async () => {
    await createStation('REF-02', 'Zaghouan');
    const off = await http()
      .patch('/api/v1/stations/REF-02')
      .set(CSRF)
      .set('Cookie', await loginAs('nadia.a'))
      .send({ status: 'inactive' });
    expect(off.body.status).toBe('inactive');
    const { body } = await reference();
    expect(body.regions).toContain('Zaghouan');
    expect(body.regions).toEqual([...body.regions].sort(compareText));
  });
});

describe('Contract', () => {
  it('the body parses against the contracts schema, with no field beyond it', async () => {
    const { body } = await reference();
    expect(Reference.parse(body)).toEqual(body);
    expect(StrictReference.safeParse(body).success).toBe(true);
  });

  it('Swagger documents API-P1 with the Reference schema', async () => {
    const res = await http().get('/api/docs-json');
    const operation = res.body.paths['/api/v1/reference'].get;
    expect(operation.summary).toMatch(/^API-P1/);
    expect(
      Object.keys(operation.responses['200'].content['application/json'].schema.properties),
    ).toEqual(['fuel_types', 'warehouses', 'regions']);
  });
});
