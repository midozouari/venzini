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

/**
 * Documents each parameter of an object query schema in Swagger: required unless the schema accepts it
 * left out (a default or optional), as API-P3's `day` is required and `page` is not (P4-T6).
 */
export function ApiZodQuery(schema: z.ZodObject): MethodDecorator {
  return applyDecorators(
    ...Object.entries(schema.shape).map(([name, field]) =>
      ApiQuery({
        name,
        required: !(field as z.ZodType).safeParse(undefined).success,
        schema: toOpenApiSchema(field as z.ZodType),
      }),
    ),
  );
}
