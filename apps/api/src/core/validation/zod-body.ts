import { Body, Injectable, type PipeTransform } from '@nestjs/common';
import { toValidationFailure } from '@venzini/contracts';
import type { z } from 'zod';
import { VenziniError } from '../errors/venzini-error';

/** Metadata key under which @ZodBody records its schema; P1-T5 reads it to build the Swagger docs. */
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
    throw new VenziniError(failure.code, failure.params, failure.field);
  }
}

/**
 * The request body, validated by a contracts schema: `create(@ZodBody(CreateUserRequest) body)`.
 * The schema is also recorded on the method, so the Swagger docs can come from the same schema (P1-T5).
 */
export function ZodBody<S extends z.ZodType>(schema: S): ParameterDecorator {
  const body = Body(new ZodValidationPipe(schema));
  return (target, propertyKey, index) => {
    if (propertyKey !== undefined)
      Reflect.defineMetadata(ZOD_BODY_SCHEMA, schema, target, propertyKey);
    body(target, propertyKey, index);
  };
}
