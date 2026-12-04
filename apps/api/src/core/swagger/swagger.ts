import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { CORRELATION_HEADER, ErrorBody } from '@venzini/contracts';
import { SWAGGER_PUBLIC_EXTENSION } from '../security/public.decorator';
import { SESSION_COOKIE } from '../security/session-cookie';
import { toOpenApiSchema } from './openapi-schema';

/** Where the docs are served (SDD 5.6, 5.11.4): outside the /api/v1 prefix. */
export const DOCS_PATH = 'api/docs';

const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'options', 'head'] as const;

/** Version of the API package (apps/api/package.json); same path from src/ and dist/. */
function apiVersion(): string {
  const file = resolve(__dirname, '../../../package.json');
  return (JSON.parse(readFileSync(file, 'utf8')) as { version: string }).version;
}

/**
 * SDD 6.1.2: every operation needs the vz_session cookie except those marked @Public(), which get
 * `security: []` (no session).
 */
function markSecurity(operation: Record<string, unknown>): void {
  const isPublic = operation[SWAGGER_PUBLIC_EXTENSION] === true;
  delete operation[SWAGGER_PUBLIC_EXTENSION];
  operation.security = isPublic ? [] : [{ [SESSION_COOKIE]: [] }];
}

/**
 * Adds what every endpoint shares (SDD 5.6.1): the session cookie requirement, the ErrorBody schema as
 * the default error response and the X-Correlation-Id header on requests (optional) and responses.
 */
function addCommonParts(document: OpenAPIObject): OpenAPIObject {
  document.components = {
    ...document.components,
    schemas: { ...document.components?.schemas, ErrorBody: toOpenApiSchema(ErrorBody) },
  };
  const correlationHeader = {
    description: 'Correlation ID of the request; the same ID is on every log line of it.',
    schema: { type: 'string' as const },
  };
  for (const pathItem of Object.values(document.paths)) {
    for (const method of METHODS) {
      const operation = pathItem[method];
      if (!operation) continue;
      markSecurity(operation as unknown as Record<string, unknown>);
      operation.parameters = [
        ...(operation.parameters ?? []),
        {
          name: CORRELATION_HEADER,
          in: 'header',
          required: false,
          description:
            'Optional: reused if it is 1-100 letters, digits or - _ . : (else replaced).',
          schema: { type: 'string', maxLength: 100, pattern: '^[A-Za-z0-9._:-]{1,100}$' },
        },
      ];
      for (const response of Object.values(operation.responses ?? {})) {
        if (!response || '$ref' in response) continue;
        response.headers = { ...response.headers, [CORRELATION_HEADER]: correlationHeader };
      }
      operation.responses = {
        ...operation.responses,
        default: {
          description: 'Error (SDD 5.6.1 error body; code and message from SRS 14.2)',
          headers: { [CORRELATION_HEADER]: correlationHeader },
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
        },
      };
    }
  }
  return document;
}

/**
 * Swagger UI at /api/docs and the OpenAPI JSON at /api/docs-json, generated from the Zod contracts
 * (ADR-04). Only outside production (SDD 5.11.4 "dev profile only", OWASP A05).
 * The docs are tooling, not an API endpoint: they sit outside /api/v1, so the request logging and the
 * X-Correlation-Id header (SDD 5.6.1, all endpoints) do not apply to them.
 */
export function setupSwagger(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('Venzini API')
    .setDescription(
      'REST/JSON API of Venzini (SDD 5.6). Every body is a Zod schema from packages/contracts.',
    )
    .setVersion(apiVersion())
    .addCookieAuth(
      SESSION_COOKIE,
      {
        type: 'apiKey',
        in: 'cookie',
        name: SESSION_COOKIE,
        description: 'Set by POST /api/v1/auth/login (HttpOnly; the browser sends it by itself).',
      },
      SESSION_COOKIE,
    )
    .build();
  const document = addCommonParts(SwaggerModule.createDocument(app, config));
  SwaggerModule.setup(DOCS_PATH, app, document, { jsonDocumentUrl: `${DOCS_PATH}-json` });
}
