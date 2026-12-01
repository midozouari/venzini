// API-P4 GET /api/v1/health against a real PostgreSQL (venzini_test, own schema).
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Health } from '@venzini/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, TestSchema } from '../support/test-app';

describe('GET /api/v1/health (API-P4)', () => {
  const schema = new TestSchema();
  let app: NestExpressApplication;

  beforeAll(async () => {
    await schema.create();
    app = await createTestApp({ schema });
  });

  afterAll(async () => {
    await app?.close();
    await schema.drop();
  });

  it('returns 200 with database "up" and matches the Health contract', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', database: 'up' });
    expect(Health.safeParse(response.body).success).toBe(true);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
  });

  it('carries an X-Correlation-Id and no X-Powered-By', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/health');
    expect(response.headers['x-correlation-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('is public: no session needed', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('Cookie', 'vz_session=not-a-real-session');
    expect(response.status).toBe(200);
  });
});
