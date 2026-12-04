// P3-T5: the real app (AppModule alone, as main.ts builds it):
// - the test-only routes do not exist there (404 ERR-API-01);
// - route scan: every production route has an endpoint ID from ENDPOINT_ACCESS (@Roles), so no route
//   can be added without deciding who may call it (TC-SEC-08: and no route exists outside the matrix, so
//   no price or equipment function). The scan itself is test/support/route-scan.ts.
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ENDPOINT_ACCESS, formatMessage } from '@venzini/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanRoutes } from '../support/route-scan';
import { createTestApp, TestSchema } from '../support/test-app';

const NOT_FOUND = { error: { code: 'ERR-API-01', message: formatMessage('ERR-API-01') } };

describe('the production app', () => {
  const schema = new TestSchema();
  let real: NestExpressApplication;
  let withTestRoutes: NestExpressApplication;

  beforeAll(async () => {
    await schema.create();
    real = await createTestApp({ schema, testRoutes: false });
    withTestRoutes = await createTestApp({ schema });
  }, 120_000);

  afterAll(async () => {
    await real?.close();
    await withTestRoutes?.close();
    await schema.drop();
  });

  it('has none of the test-only routes: they answer 404 ERR-API-01', async () => {
    const http = () => request(real.getHttpServer());
    const responses = [
      await http().get('/api/v1/test-only/crash'),
      await http()
        .post('/api/v1/test-only/login-shape')
        .set('X-Requested-With', 'venzini')
        .send({ login: 'sara.m', password: 'x' }),
      await http().get('/api/v1/test-only/guards/admin'),
      await http().post('/api/v1/test-only/echo').set('X-Requested-With', 'venzini').send({}),
    ];
    for (const res of responses) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual(NOT_FOUND);
    }
  });

  it('route scan: every route has an endpoint ID, with the access of ENDPOINT_ACCESS', () => {
    const routes = scanRoutes(real);
    // The endpoints built so far; later phases add theirs.
    expect(routes.map((r) => r.endpoint)).toEqual(
      expect.arrayContaining([
        'API-01',
        'API-02',
        'API-03',
        'API-04',
        'API-05',
        'API-P1',
        'API-P4',
      ]),
    );
    // TC-SEC-08 (SRS §20): no price setting or equipment control route exists.
    for (const { path } of routes) expect(path).not.toMatch(/price|equipment|pump|valve/i);
    for (const { route, endpoint, access } of routes) {
      expect(endpoint, route).toBeDefined();
      expect(Object.keys(ENDPOINT_ACCESS), route).toContain(endpoint);
      expect(access, route).toEqual(ENDPOINT_ACCESS[endpoint as keyof typeof ENDPOINT_ACCESS]);
    }
  });

  it('the scan would catch a route without one (the test-only routes have none)', () => {
    const missing = scanRoutes(withTestRoutes).filter((r) => r.endpoint === undefined);
    expect(missing.map((r) => r.route)).toContain('TestGuardRoutesController.unmarked');
  });
});
