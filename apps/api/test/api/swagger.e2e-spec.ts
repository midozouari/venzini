// Swagger docs (SDD 5.6, ADR-04): available outside production, a JSON 404 in production.
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  formatMessage,
  EditRequest,
  PlanDecisionRequest,
  SaveResourcesRequest,
  StopDecisionRequest,
  UpdateTripRequest,
} from '@venzini/contracts';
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

    it('documents the Phase 4 endpoints API-06, API-07, API-08 and API-P3 completely (P4-T6)', async () => {
      const document = (await request(development.getHttpServer()).get('/api/docs-json')).body;
      const json = (op: { requestBody?: unknown; responses: Record<string, unknown> }) =>
        (op.responses['200'] as { content: Record<string, { schema: unknown }> }).content[
          'application/json'
        ]!.schema;
      const params = (op: { parameters: { name: string; in: string; required: boolean }[] }) =>
        op.parameters
          .filter((p) => p.in !== 'header') // X-Correlation-Id, on every operation
          .map(({ name, in: where, required }) => ({ name, in: where, required }));

      const read = document.paths['/api/v1/resources/{day}'].get;
      const save = document.paths['/api/v1/resources/{day}'].put;
      const update = document.paths['/api/v1/trips/{routeId}'].patch;
      const list = document.paths['/api/v1/trips'].get;
      for (const [op, id] of [
        [read, 'API-06'],
        [save, 'API-07'],
        [update, 'API-08'],
        [list, 'API-P3'],
      ] as const) {
        expect(op.summary).toMatch(new RegExp(`^${id} `));
        expect(op.description.length).toBeGreaterThan(100);
        expect(json(op)).toBeTruthy();
        expect(op.responses.default.content['application/json'].schema).toEqual({
          $ref: '#/components/schemas/ErrorBody',
        });
      }
      expect(params(read)).toEqual([{ name: 'day', in: 'path', required: true }]);
      expect(params(update)).toEqual([{ name: 'routeId', in: 'path', required: true }]);
      expect(params(list)).toEqual([
        { name: 'day', in: 'query', required: true },
        { name: 'page', in: 'query', required: false },
        { name: 'page_size', in: 'query', required: false },
      ]);

      // The request bodies come from the contracts, and every example is a valid request.
      const examples = (op: { requestBody: { content: Record<string, unknown> } }) =>
        Object.values(
          (
            op.requestBody.content['application/json'] as {
              examples: Record<string, { value: unknown }>;
            }
          ).examples,
        ).map((e) => e.value);
      expect(save.requestBody.content['application/json'].schema.required).toEqual([
        'tankers',
        'drivers',
        'stock',
      ]);
      expect(examples(save)).toHaveLength(1);
      for (const value of examples(save))
        expect(SaveResourcesRequest.safeParse(value).success).toBe(true);
      expect(examples(update)).toHaveLength(3);
      for (const value of examples(update))
        expect(UpdateTripRequest.safeParse(value).success).toBe(true);
    });

    it('documents API-13, with its four kinds, and API-14 (P7)', async () => {
      const document = (await request(development.getHttpServer()).get('/api/docs-json')).body;
      const edit = document.paths['/api/v1/plans/{id}/edits'].post;
      const limits = document.paths['/api/v1/plans/{id}/limits'].get;
      expect(edit.summary).toMatch(/^API-13 /);
      expect(limits.summary).toMatch(/^API-14 /);
      expect(Object.keys(edit.responses)).toContain('200');
      const { schema, examples } = edit.requestBody.content['application/json'];
      const { requestBody, summary, description } = edit;
      const text = JSON.stringify({ requestBody, summary, description });
      for (const kind of ['reorder', 'move', 'quantity', 'reset'])
        expect(text).toContain(`"${kind}"`);
      expect(Object.keys(examples)).toHaveLength(4);
      expect(schema).toBeTruthy();
      for (const { value } of Object.values(examples as Record<string, { value: unknown }>))
        expect(EditRequest.safeParse(value).success).toBe(true);
    });

    it('documents API-15 and API-16 with valid examples (P7)', async () => {
      const { paths } = (await request(development.getHttpServer()).get('/api/docs-json')).body;
      for (const [path, id, schema, names] of [
        ['stops/{stopId}/decision', 'API-15', StopDecisionRequest, ['approve', 'reject']],
        ['decision', 'API-16', PlanDecisionRequest, ['approve_all', 'reject_all']],
      ] as const) {
        const { post } = paths[`/api/v1/plans/{id}/${path}`];
        expect(post.summary).toMatch(new RegExp(`^${id} `));
        for (const code of ['ERR-PLAN-04', 'ERR-VAL-04', 'ERR-API-03', 'ERR-SYS-04'])
          expect(post.description).toContain(code);
        expect(Object.keys(post.responses)).toContain('200');
        const { examples } = post.requestBody.content['application/json'];
        expect(Object.keys(examples)).toEqual(names);
        for (const { value } of Object.values(examples as Record<string, { value: unknown }>))
          expect(schema.safeParse(value).success).toBe(true);
      }
    });

    it('documents API-17 and API-18: every filter, and nothing but GET (P7)', async () => {
      const { paths } = (await request(development.getHttpServer()).get('/api/docs-json')).body;
      const list = paths['/api/v1/decisions'];
      const one = paths['/api/v1/decisions/{id}'];
      expect([Object.keys(list), Object.keys(one)]).toEqual([['get'], ['get']]);
      expect(list.get.summary).toMatch(/^API-17 /);
      expect(one.get.summary).toMatch(/^API-18 /);
      type Parameter = { name: string; in: string; required: boolean };
      const query = (list.get.parameters as Parameter[])
        .filter((p) => p.in === 'query')
        .map((p) => [p.name, p.required]);
      expect(query.toSorted(([a], [b]) => String(a).localeCompare(String(b)))).toEqual(
        ['from', 'page', 'page_size', 'q', 'station', 'to', 'type', 'user'].map((n) => [n, false]),
      );
      const { schema } = one.get.responses['200'].content['application/json'];
      expect(JSON.stringify(schema.properties.final_version)).toContain('manager_name');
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
