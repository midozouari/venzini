import { applyDecorators, SetMetadata } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import type { z } from 'zod';
import { toOpenApiSchema } from './openapi-schema';

/** Metadata key: the success status and contracts schema of a route, read by the response-contract test. */
export const ZOD_RESPONSE = 'venzini:zod-response';

/** What @ZodResponse stores on a route. */
export interface ZodResponseMeta {
  status: number;
  schema: z.ZodType;
}

/**
 * Documents a success response with its contracts schema: `@ZodResponse(200, Health)`.
 * Error responses are added to every operation by the Swagger setup (ErrorBody, SDD 5.6.1).
 * It only documents: the schema is also stored (ZOD_RESPONSE) so the API tests can check that every
 * route's real response parses against it strictly (P3-T9, security-matrix.e2e-spec.ts).
 */
export function ZodResponse(status: number, schema: z.ZodType, description = 'Success') {
  const meta: ZodResponseMeta = { status, schema };
  return applyDecorators(
    ApiResponse({ status, description, schema: toOpenApiSchema(schema) }),
    SetMetadata(ZOD_RESPONSE, meta),
  );
}
