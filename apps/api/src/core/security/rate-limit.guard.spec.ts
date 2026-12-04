// RateLimitGuard (SDD 5.6.1): who is counted (user or IP) and which throttler a route uses.
import { Reflector } from '@nestjs/core';
import { ThrottlerStorageService } from '@nestjs/throttler';
import { describe, expect, it } from 'vitest';
import { httpContext } from '../../testing/http-context';
import { RateLimit, THROTTLERS } from './rate-limit';
import { RateLimitGuard, trackerOf } from './rate-limit.guard';
import { setSessionUser } from './session-user';

describe('trackerOf: equivalence partitioning', () => {
  it('a logged-in request is counted by user ID', () => {
    const req = { ip: '10.0.0.1' };
    setSessionUser(req, { id: 'u-1', fullName: 'U', role: 'manager', sessionId: 's' });
    expect(trackerOf(req)).toBe('user:u-1');
  });

  it('otherwise by IP, with a different prefix', () => {
    expect(trackerOf({ ip: '10.0.0.1' })).toBe('ip:10.0.0.1');
    expect(trackerOf({})).toBe('ip:unknown');
  });
});

describe('RateLimitGuard: one throttler per route', () => {
  class Controller {
    @RateLimit('plan')
    plan() {}
    other() {}
  }

  async function countsAfter(handler: () => void, calls: number) {
    const storage = new ThrottlerStorageService();
    const guard = new RateLimitGuard({ throttlers: THROTTLERS }, storage, new Reflector());
    await guard.onModuleInit();
    for (let i = 0; i < calls; i++) {
      await guard.canActivate(httpContext({ ip: '10.0.0.9', headers: {} }, handler, Controller));
    }
    const counts = Object.fromEntries(
      [...storage.storage.entries()].map(([key, record]) => [
        key,
        record.totalHits.get(key.split(':')[0]!),
      ]),
    );
    storage.onApplicationShutdown();
    return counts;
  }

  it('a @RateLimit("plan") route counts only against plan', async () => {
    expect(await countsAfter(Controller.prototype.plan, 2)).toEqual({ 'plan:ip:10.0.0.9': 2 });
  });

  it('any other route counts only against default', async () => {
    expect(await countsAfter(Controller.prototype.other, 3)).toEqual({ 'default:ip:10.0.0.9': 3 });
  });

  it('the 7th plan request in a minute is refused', async () => {
    await expect(countsAfter(Controller.prototype.plan, 7)).rejects.toThrow(/Too Many Requests/i);
  });
});
