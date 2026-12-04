// Swagger docs (SDD 5.6, ADR-04): available outside production, a JSON 404 in production.
import type { NestExpressApplication } from '@nestjs/platform-express';
import { formatMessage } from '@venzini/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, TestSchema } from '../support/test-app';

describe('Swagger docs', () => {
  const schema = new TestSchema();
  let development: NestExpressApplication;
  let production: NestExpressApplication;

  beforeAll(async () => {
    await schema.create();
    development = await createTestApp({ schema, nodeEnv: 'development' });
    production = await createTestApp({ schema, nodeEnv: 'production' });
  });

  afterAll(async () => {
    await development?.close();
    await production?.close();
    await schema.drop();
  });

  describe('outside production', () => {
    it('serves the Swagger UI at /api/docs', async () => {
      const response = await request(development.getHttpServer()).get('/api/docs');
      expect(response.status).toBe(200);
      expect(response.headers['content-type']).toMatch(/^text\/html/);
      expect(response.text).toContain('Swagger UI');
    });

    it('generates the OpenAPI document from the Zod contracts', async () => {
      const response = await request(development.getHttpServer()).get('/api/docs-json');
      expect(response.status).toBe(200);
      const document = response.body;
      expect(document.info).toMatchObject({ title: 'Venzini API', version: '0.0.0' });

      const health = document.paths['/api/v1/health'].get;
      expect(health.responses['200'].content['application/json'].schema).toMatchObject({
        type: 'object',
        properties: { status: { enum: ['ok'] }, database: { enum: ['up', 'down'] } },
        required: ['status'],
      });
      expect(health.responses.default.content['application/json'].schema).toEqual({
        $ref: '#/components/schemas/ErrorBody',
      });
      expect(health.responses['200'].headers).toHaveProperty('X-Correlation-Id');
      expect(document.components.schemas.ErrorBody.required).toEqual(['error']);

      // @ZodBody documents request bodies from the same schema the pipe validates.
      const login = document.paths['/api/v1/test-only/login-shape'].post;
      expect(login.requestBody.content['application/json'].schema).toMatchObject({
        properties: {
          login: { type: 'string', minLength: 3, maxLength: 40 },
          password: { type: 'string', minLength: 1, maxLength: 200 },
        },
        required: ['login', 'password'],
      });
    });

    it('marks every operation with the vz_session cookie except the public ones (SDD 6.1.2)', async () => {
      const document = (await request(development.getHttpServer()).get('/api/docs-json')).body;
      expect(document.components.securitySchemes.vz_session).toMatchObject({
        type: 'apiKey',
        in: 'cookie',
        name: 'vz_session',
      });
      expect(document.paths['/api/v1/auth/login'].post.security).toEqual([]);
      expect(document.paths['/api/v1/health'].get.security).toEqual([]);
      expect(document.paths['/api/v1/auth/logout'].post.security).toEqual([{ vz_session: [] }]);
      expect(document.paths['/api/v1/me'].get.security).toEqual([{ vz_session: [] }]);
      // The internal marker never reaches the published document.
      expect(JSON.stringify(document)).not.toContain('x-venzini-public');
    });

    it('asks for X-Requested-With: venzini on POST, PUT, PATCH and DELETE only (CSRF, P3-T5)', async () => {
      const document = (await request(development.getHttpServer()).get('/api/docs-json')).body;
      const csrfParam = (operation: { parameters?: { name: string }[] }) =>
        operation.parameters?.find((p) => p.name === 'X-Requested-With');
      for (const path of ['/api/v1/auth/login', '/api/v1/auth/logout']) {
        expect(csrfParam(document.paths[path].post)).toMatchObject({
          in: 'header',
          required: true,
          schema: { enum: ['venzini'], default: 'venzini' },
        });
      }
      expect(csrfParam(document.paths['/api/v1/me'].get)).toBeUndefined();
      expect(csrfParam(document.paths['/api/v1/health'].get)).toBeUndefined();
    });
  });

  describe('in production', () => {
    it.each(['/api/docs', '/api/docs-json'])(
      '%s returns the JSON 404 (ERR-API-01)',
      async (path) => {
        const response = await request(production.getHttpServer()).get(path);
        expect(response.status).toBe(404);
        expect(response.headers['content-type']).toMatch(/^application\/json/);
        expect(response.body).toEqual({
          error: { code: 'ERR-API-01', message: formatMessage('ERR-API-01') },
        });
        expect(response.headers['x-correlation-id']).toBeTruthy();
      },
    );

    it('the API itself still answers', async () => {
      const response = await request(production.getHttpServer()).get('/api/v1/health');
      expect(response.status).toBe(200);
    });
  });
});
