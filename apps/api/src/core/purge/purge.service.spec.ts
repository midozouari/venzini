// When the daily purge runs (SDD 5.5.5), without a database: what it deletes is in test/api/purge.e2e-spec.ts.
import type { PinoLogger } from 'nestjs-pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service';
import { DAILY, type Purged, PurgeService } from './purge.service';

const DAY = 24 * 60 * 60_000;
const NOTHING: Purged = { plans: 0, forecasts: 0, sessions: 0, login_attempts: 0 };

function setup() {
  const query = vi.fn<() => Promise<Purged[]>>().mockResolvedValue([NOTHING]);
  const logger = { setContext: vi.fn(), info: vi.fn(), error: vi.fn() };
  const service = new PurgeService(
    { $queryRaw: query } as unknown as PrismaService,
    logger as unknown as PinoLogger,
    DAILY,
  );
  return { query, logger, service };
}

describe('PurgeService', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('runs once a minute after the start, then every day', async () => {
    const { query, service } = setup();
    service.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(59_999);
    expect(query).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(query).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(DAY - 1);
    expect(query).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('goes on until nothing is left, and logs the numbers of all the calls', async () => {
    const { query, logger, service } = setup();
    query
      .mockResolvedValueOnce([{ plans: 500, forecasts: 5_000, sessions: 3, login_attempts: 0 }])
      .mockResolvedValueOnce([{ plans: 1, forecasts: 0, sessions: 0, login_attempts: 0 }]);
    await service.purge();
    expect(query).toHaveBeenCalledTimes(3);
    expect(logger.info.mock.calls).toEqual([
      [
        {
          plans: 501,
          forecasts: 5_000,
          sessions: 3,
          login_attempts: 0,
          runtime_ms: expect.any(Number) as number,
        },
        'daily purge done',
      ],
    ]);
  });

  it('never runs twice at the same moment: a slow one moves the next one', async () => {
    const { query, service } = setup();
    let finish!: (rows: Purged[]) => void;
    query.mockReturnValueOnce(new Promise((done) => (finish = done)));
    service.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(3 * DAY);
    expect(query).toHaveBeenCalledTimes(1);
    finish([NOTHING]);
    await vi.advanceTimersByTimeAsync(DAY);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('logs a failure and tries again the next day', async () => {
    const { query, logger, service } = setup();
    const failure = new Error('no database');
    query.mockRejectedValueOnce(failure);
    service.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ err: failure }),
      'daily purge failed, the next one tries again',
    );
    await vi.advanceTimersByTimeAsync(DAY);
    expect(query).toHaveBeenCalledTimes(2);
    expect(logger.info).toHaveBeenCalledTimes(1);
  });

  it('a stop of the API ends it after the running call, and none follows', async () => {
    const { query, service } = setup();
    let finish!: (rows: Purged[]) => void;
    query.mockReturnValueOnce(new Promise((done) => (finish = done)));
    service.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(60_000);
    let stopped = false;
    const stop = service.onModuleDestroy().then(() => (stopped = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(stopped).toBe(false);
    finish([{ ...NOTHING, plans: 500 }]);
    await stop;
    await vi.advanceTimersByTimeAsync(3 * DAY);
    expect(query).toHaveBeenCalledTimes(1);
  });
});
