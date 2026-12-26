import { Body, Injectable, type PipeTransform } from '@nestjs/common';
import { ApiBody } from '@nestjs/swagger';
import { toValidationFailure } from '@venzini/contracts';
import type { z } from 'zod';
import { VenziniError } from '../errors/venzini-error';
import { toOpenApiSchema } from '../swagger/openapi-schema';

/** Metadata key under which @ZodBody records its schema on the method. */
export const ZOD_BODY_SCHEMA = 'venzini:zod-body-schema';

/**
 * Checks a value against a Zod schema (SDD 5.6.1: the schema runs on the server for every write).
 * On failure it throws ERR-VAL-01 or ERR-VAL-02 naming the field; on success it returns the parsed data.
 */
@Injectable()
export class ZodValidationPipe<S extends z.ZodType> implements PipeTransform<unknown, z.infer<S>> {
  constructor(readonly schema: S) {}

  transform(value: unknown): z.infer<S> {
    const result = this.schema.safeParse(value ?? {});
    if (result.success) return result.data;
    const failure = toValidationFailure(result.error);
    throw new VenziniError(failure.code, failure.params, { field: failure.field });
  }
}

/**
 * The request body, validated by a contracts schema: `create(@ZodBody(CreateUserRequest) body)`.
 * The same schema documents the body in Swagger (ADR-04), so validation and docs never disagree; the
 * optional named examples fill Swagger's "Try it out" (P4-T6).
 */
export function ZodBody<S extends z.ZodType>(
  schema: S,
  examples?: Record<string, { summary: string; value: z.input<S> }>,
): ParameterDecorator {
  const body = Body(new ZodValidationPipe(schema));
  return (target, propertyKey, index) => {
    body(target, propertyKey, index);
    if (propertyKey === undefined) return;
    Reflect.defineMetadata(ZOD_BODY_SCHEMA, schema, target, propertyKey);
    // ApiBody is a method decorator: apply it to the method this parameter belongs to.
    const descriptor = Object.getOwnPropertyDescriptor(target, propertyKey);
    if (descriptor) {
      ApiBody({ required: true, schema: toOpenApiSchema(schema), examples })(
        target,
        propertyKey,
        descriptor,
      );
    }
  };
}
