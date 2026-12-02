import 'reflect-metadata';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service';
import { HealthController } from './health.controller';

/** A controller whose database check returns the given promise. */
function controllerWith(queryRaw: () => Promise<unknown>): HealthController {
  return new HealthController({ $queryRaw: queryRaw } as unknown as PrismaService);
}

describe('HealthController (API-P4)', () => {
  afterEach(() => vi.useRealTimers());

  it('reports the database "up" when the quick check answers', async () => {
    await expect(controllerWith(() => Promise.resolve([1])).health()).resolves.toEqual({
      status: 'ok',
      database: 'up',
    });
  });

  it('reports the database "down" (still status ok) when the check fails', async () => {
    const failing = () => Promise.reject(new Error('ECONNREFUSED'));
    await expect(controllerWith(failing).health()).resolves.toEqual({
      status: 'ok',
      database: 'down',
    });
  });

  it('reports "down" after 1 s when the check hangs, instead of waiting', async () => {
    vi.useFakeTimers();
    const hanging = () => new Promise<never>(() => undefined);
    const result = controllerWith(hanging).health();
    await vi.advanceTimersByTimeAsync(999);
    let settled = false;
    void result.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toEqual({ status: 'ok', database: 'down' });
  });
});
