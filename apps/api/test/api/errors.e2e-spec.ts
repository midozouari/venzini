// SDD 5.6.1 common rules against the real app: error body, correlation ID, validation, crashes.
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ErrorBody, formatMessage } from '@venzini/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, TestSchema } from '../support/test-app';

/** CsrfGuard (P3-T5): every POST carries it. */
const CSRF = { 'X-Requested-With': 'venzini' };

const NOT_FOUND = {
  error: { code: 'ERR-API-01', message: formatMessage('ERR-API-01') },
};

describe('error body, correlation ID and validation (SDD 5.6.1, 6.2)', () => {
  const schema = new TestSchema();
  let app: NestExpressApplication;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    await schema.create();
    app = await createTestApp({ schema });
  });

  afterAll(async () => {
    await app?.close();
    await schema.drop();
  });

  describe('unknown routes return ERR-API-01 with an X-Correlation-Id', () => {
    it.each(['/api/v1/nope', '/api/v1/plans/PL-0000/unknown'])(
      'inside /api/v1: %s',
      async (path) => {
        const response = await http().get(path);
        expect(response.status).toBe(404);
        expect(response.body).toEqual(NOT_FOUND);
        expect(ErrorBody.safeParse(response.body).success).toBe(true);
        expect(response.headers['x-correlation-id']).toBeTruthy();
      },
    );

    it.each(['/', '/favicon.ico', '/api/other?x=1', '/api/docsx'])(
      'outside /api/v1: %s',
      async (path) => {
        const response = await http().get(path);
        expect(response.status).toBe(404);
        expect(response.headers['content-type']).toMatch(/^application\/json/);
        expect(response.body).toEqual(NOT_FOUND);
        expect(response.headers['x-correlation-id']).toBeTruthy();
      },
    );

    it('outside /api/v1 for a POST too', async () => {
      const response = await http().post('/api/whatever').send({ a: 1 });
      expect(response.status).toBe(404);
      expect(response.body).toEqual(NOT_FOUND);
    });
  });

  describe('correlation ID', () => {
    it('a safe ID sent by the client comes back unchanged', async () => {
      const response = await http().get('/api/v1/health').set('X-Correlation-Id', 'test-corr-001');
      expect(response.headers['x-correlation-id']).toBe('test-corr-001');
    });

    it('also on error responses, inside and outside /api/v1', async () => {
      const inside = await http().get('/api/v1/nope').set('X-Correlation-Id', 'test-corr-002');
      const outside = await http().get('/nope').set('X-Correlation-Id', 'test-corr-003');
      expect(inside.headers['x-correlation-id']).toBe('test-corr-002');
      expect(outside.headers['x-correlation-id']).toBe('test-corr-003');
    });

    it('an unsafe ID is replaced by a new UUID', async () => {
      const response = await http().get('/api/v1/health').set('X-Correlation-Id', 'bad id"x');
      expect(response.headers['x-correlation-id']).toMatch(/^[0-9a-f-]{36}$/);
    });
  });

  describe('unexpected crash', () => {
    it('returns ERR-SYS-01 with the generic message and no internal detail', async () => {
      const response = await http().get('/api/v1/test-only/crash');
      expect(response.status).toBe(500);
      expect(response.body).toEqual({
        error: { code: 'ERR-SYS-01', message: formatMessage('ERR-SYS-01', {}, 'unexpected') },
      });
      expect(response.text).not.toMatch(/stack|\bat\s|secret|test-only crash|\.ts:\d/i);
      expect(response.headers['x-correlation-id']).toBeTruthy();
    });
  });

  describe('Zod validation (SDD 5.6.1: the error names the field)', () => {
    it('a missing value returns ERR-VAL-01 with the field', async () => {
      const response = await http()
        .post('/api/v1/test-only/login-shape')
        .set(CSRF)
        .send({ login: 'sara.m', password: '' });
      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        error: { code: 'ERR-VAL-01', message: 'Password is required.', field: 'password' },
      });
    });

    it('a broken rule returns ERR-VAL-02 with the field', async () => {
      const response = await http()
        .post('/api/v1/test-only/login-shape')
        .set(CSRF)
        .send({ login: 'sa', password: 'x' });
      expect(response.status).toBe(400);
      expect(response.body.error).toMatchObject({ code: 'ERR-VAL-02', field: 'login' });
      expect(response.body.error.message).toMatch(/^Login: /);
    });

    it('a nested field is named by its path', async () => {
      const response = await http()
        .post('/api/v1/test-only/stock')
        .set(CSRF)
        .send({ name: 'WH-1', stock: [{ stock_l: 10 }, { stock_l: -1 }] });
      expect(response.status).toBe(400);
      expect(response.body.error).toMatchObject({ code: 'ERR-VAL-02', field: 'stock[1].stock_l' });
    });

    it('an extra field is refused', async () => {
      const response = await http()
        .post('/api/v1/test-only/login-shape')
        .set(CSRF)
        .send({ login: 'sara.m', password: 'x', role: 'admin' });
      expect(response.status).toBe(400);
      expect(response.body.error).toMatchObject({ code: 'ERR-VAL-02', field: 'role' });
    });

    it('broken JSON returns ERR-VAL-02 for the request body', async () => {
      const response = await http()
        .post('/api/v1/test-only/login-shape')
        .set(CSRF)
        .set('Content-Type', 'application/json')
        .send('{"login": ');
      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        error: { code: 'ERR-VAL-02', message: 'Request body: must be valid JSON' },
      });
    });

    it('a valid body passes through', async () => {
      const response = await http()
        .post('/api/v1/test-only/login-shape')
        .set(CSRF)
        .send({ login: 'sara.m', password: 'venzini-demo' });
      expect(response.status).toBe(201);
      expect(response.body).toEqual({ ok: true, login: 'sara.m' });
    });
  });

  it('no response carries X-Powered-By', async () => {
    const responses = await Promise.all([
      http().get('/api/v1/health'),
      http().get('/api/v1/nope'),
      http().get('/nope'),
      http().get('/api/v1/test-only/crash'),
      http().post('/api/v1/test-only/login-shape').set(CSRF).send({}),
      http().get('/api/docs'),
    ]);
    for (const response of responses) expect(response.headers['x-powered-by']).toBeUndefined();
  });
});
