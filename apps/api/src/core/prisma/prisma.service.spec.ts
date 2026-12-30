import 'reflect-metadata';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../config/config.schema';
import {
  DatabaseUnavailableError,
  isDatabaseTimeLimit,
  PrismaService,
  splitSchema,
} from './prisma.service';

const config: AppConfig = {
  nodeEnv: 'test',
  port: 3000,
  // Never contacted: every query below is replaced by a fake.
  databaseUrl: 'postgresql://venzini_app:app-secret-123@127.0.0.1:1/venzini',
  logLevel: 'silent',
  logFileDir: undefined,
  trustedProxies: 0,
  providers: { weather: 'simulated', events: 'simulated', distance: 'simulated' },
  jwtSecret: 'test-only-jwt-secret-32-chars-xx',
  sessionIdleMin: 30,
  forecastEngine: 'auto',
  routing: { seed: 42, maxEvals: 200_000, timeLimitMs: 8_000 },
};

/** A PrismaService whose $queryRaw is replaced by the given fake. */
function serviceWith(queryRaw: () => Promise<unknown>): PrismaService {
  const service = new PrismaService(config);
  Object.defineProperty(service, '$queryRaw', { value: queryRaw });
  return service;
}

/** The error onModuleInit throws (fails the test if it does not throw). */
async function startupError(service: PrismaService): Promise<Error> {
  try {
    await service.onModuleInit();
  } catch (error) {
    return error as Error;
  }
  throw new Error('onModuleInit did not throw');
}

describe('PrismaService start-up check (fail fast)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('connects when the database answers', async () => {
    const queryRaw = vi.fn().mockResolvedValue([{ '?column?': 1 }]);
    await expect(serviceWith(queryRaw).onModuleInit()).resolves.toBeUndefined();
    expect(queryRaw).toHaveBeenCalledOnce();
  });

  it("throws DatabaseUnavailableError with Prisma's error code", async () => {
    const error = Object.assign(new Error('\nInvalid `prisma.$queryRaw()` invocation:\n\n\n'), {
      code: 'ECONNREFUSED',
    });
    const service = serviceWith(() => Promise.reject(error));
    await expect(service.onModuleInit()).rejects.toThrow(DatabaseUnavailableError);
    await expect(service.onModuleInit()).rejects.toThrow(
      'The database is not reachable (DATABASE_URL): (ECONNREFUSED)',
    );
  });

  it('never puts the connection string (and its password) in the message', async () => {
    const error = new Error(
      'connect failed for postgresql://venzini_app:app-secret-123@db:5432/venzini (timeout)',
    );
    const thrown = await startupError(serviceWith(() => Promise.reject(error)));
    expect(thrown.message).not.toContain('app-secret-123');
    expect(thrown.message).not.toContain('postgresql://');
    expect(thrown.message).toContain('<DATABASE_URL>');
  });

  it('keeps a useful reason from a non-Error value', async () => {
    const thrown = await startupError(serviceWith(() => Promise.reject('socket closed')));
    expect(thrown.message).toContain('socket closed');
  });
});

describe('splitSchema (Prisma schema parameter)', () => {
  it('keeps a URL without schema as it is (public)', () => {
    expect(splitSchema(config.databaseUrl)).toEqual({ connectionString: config.databaseUrl });
  });

  it('takes the schema out of the connection string for the adapter', () => {
    const { connectionString, schema } = splitSchema(
      'postgresql://u:p@localhost:5433/venzini_test?options=-c+search_path%3Dt_1&schema=t_1',
    );
    expect(schema).toBe('t_1');
    expect(new URL(connectionString).searchParams.has('schema')).toBe(false);
    expect(new URL(connectionString).searchParams.get('options')).toBe('-c search_path=t_1');
  });
});

describe('isDatabaseTimeLimit (P8-T6)', () => {
  it.each([
    [{ code: 'P2024' }, true],
    [{ code: 'P2028' }, true],
    [{ code: 'P2010', meta: { code: '57014' } }, true],
    [{ name: 'DriverAdapterError', cause: { originalCode: '57014' } }, true],
    [{ code: 'P2002' }, false],
    [new Error('57014 is only a number in this text'), false],
    [undefined, false],
    [null, false],
  ])('%j: %s', (error, expected) => {
    expect(isDatabaseTimeLimit(error)).toBe(expected);
  });
});
