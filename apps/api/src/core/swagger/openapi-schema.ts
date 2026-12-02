import type { SchemaObject } from '@nestjs/swagger';
import { z } from 'zod';

/**
 * A contracts Zod schema as an OpenAPI 3.0 schema (ADR-04: the OpenAPI document is generated from the
 * Zod contracts). Swagger UI shows exactly what the API validates and returns.
 */
export function toOpenApiSchema(schema: z.ZodType): SchemaObject {
  return z.toJSONSchema(schema, { target: 'openapi-3.0', unrepresentable: 'any' }) as SchemaObject;
}
