import 'reflect-metadata';
import { LoginRequest } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { VenziniError } from '../errors/venzini-error';
import { ZOD_BODY_SCHEMA, ZodBody, ZodValidationPipe } from './zod-body';

/** Runs the pipe and returns the VenziniError it throws. */
function failure(pipe: ZodValidationPipe<z.ZodType>, value: unknown): VenziniError {
  try {
    pipe.transform(value);
  } catch (error) {
    if (error instanceof VenziniError) return error;
    throw error;
  }
  throw new Error('the pipe did not throw');
}

describe('ZodValidationPipe (SDD 5.6.1)', () => {
  const pipe = new ZodValidationPipe(LoginRequest);

  it('returns the parsed body when it is valid', () => {
    expect(pipe.transform({ login: 'sara.m', password: 'venzini-demo' })).toEqual({
      login: 'sara.m',
      password: 'venzini-demo',
    });
  });

  it('throws ERR-VAL-01 naming the field when a value is missing', () => {
    const error = failure(pipe, { login: 'sara.m' });
    expect(error).toMatchObject({ code: 'ERR-VAL-01', field: 'password' });
    expect(error.params).toEqual({ field: 'Password' });
  });

  it('throws ERR-VAL-02 naming the field when a rule is broken', () => {
    const error = failure(pipe, { login: 'sa', password: 'x' });
    expect(error).toMatchObject({ code: 'ERR-VAL-02', field: 'login' });
    expect(error.params.field).toBe('Login');
  });

  it('treats a missing body as an empty object (every required field is missing)', () => {
    expect(failure(pipe, undefined)).toMatchObject({ code: 'ERR-VAL-01', field: 'login' });
  });

  it('names a nested field by its path', () => {
    const nested = new ZodValidationPipe(
      z.object({ stock: z.array(z.object({ stock_l: z.number().min(0) })) }),
    );
    expect(failure(nested, { stock: [{ stock_l: 1 }, { stock_l: -5 }] })).toMatchObject({
      code: 'ERR-VAL-02',
      field: 'stock[1].stock_l',
    });
  });
});

describe('@ZodBody', () => {
  class Example {
    create(@ZodBody(LoginRequest) body: unknown) {
      return body;
    }
  }

  it('records the schema on the method', () => {
    expect(Reflect.getMetadata(ZOD_BODY_SCHEMA, Example.prototype, 'create')).toBe(LoginRequest);
  });

  it('documents the request body in Swagger from the same schema (ADR-04)', () => {
    const parameters = Reflect.getMetadata('swagger/apiParameters', Example.prototype.create) as {
      in: string;
      required: boolean;
      schema: { properties: Record<string, unknown>; required: string[] };
    }[];
    const body = parameters.find((parameter) => parameter.in === 'body');
    expect(body?.required).toBe(true);
    expect(body?.schema.required).toEqual(['login', 'password']);
    expect(body?.schema.properties.login).toMatchObject({ minLength: 3, maxLength: 40 });
  });
});
