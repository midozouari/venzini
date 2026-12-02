import { applyDecorators } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import type { z } from 'zod';
import { toOpenApiSchema } from './openapi-schema';

/**
 * Documents a success response with its contracts schema: `@ZodResponse(200, Health)`.
 * Error responses are added to every operation by the Swagger setup (ErrorBody, SDD 5.6.1).
 */
export function ZodResponse(status: number, schema: z.ZodType, description = 'Success') {
  return applyDecorators(ApiResponse({ status, description, schema: toOpenApiSchema(schema) }));
}
