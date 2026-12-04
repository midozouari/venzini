import { applyDecorators, Query } from '@nestjs/common';
import { ApiQuery } from '@nestjs/swagger';
import type { z } from 'zod';
import { toOpenApiSchema } from '../swagger/openapi-schema';
import { ZodValidationPipe } from './zod-body';

/**
 * The query string, validated by a contracts schema: `list(@ZodQuery(PageQuery) query)`. Same errors as
 * @ZodBody (ERR-VAL-01 / ERR-VAL-02 naming the parameter).
 */
export function ZodQuery<S extends z.ZodType>(schema: S): ParameterDecorator {
  return Query(new ZodValidationPipe(schema));
}

/** Documents each parameter of an object query schema in Swagger (all optional: they have defaults). */
export function ApiZodQuery(schema: z.ZodObject): MethodDecorator {
  return applyDecorators(
    ...Object.entries(schema.shape).map(([name, field]) =>
      ApiQuery({ name, required: false, schema: toOpenApiSchema(field as z.ZodType) }),
    ),
  );
}
