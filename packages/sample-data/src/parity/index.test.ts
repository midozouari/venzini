import { ENDPOINT_ACCESS } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { PHASE_4_CASES, PHASE_6_CASES, PHASE_7_CASES, PHASE_8_CASES } from './index';

const ALL = [...PHASE_4_CASES, ...PHASE_6_CASES, ...PHASE_7_CASES, ...PHASE_8_CASES];

describe('the parity tables together (P8-T1)', () => {
  it('has cases for each of the 23 endpoints, a good answer included', () => {
    const endpoints = Object.keys(ENDPOINT_ACCESS);
    expect(endpoints).toHaveLength(23);
    for (const endpoint of endpoints) {
      const good = ALL.filter((c) => c.endpoint === endpoint && c.expect.status < 300);
      expect(good.length, endpoint).toBeGreaterThan(0);
    }
  });

  it.each(Object.entries(ENDPOINT_ACCESS).filter(([, access]) => access !== 'public'))(
    '%s is refused without a session and for every role that may not call it',
    (endpoint, access) => {
      const refused = (as: string, status: number) =>
        ALL.some((c) => c.endpoint === endpoint && c.as === as && c.expect.status === status);
      expect(refused('none', 401)).toBe(true);
      for (const role of ['manager', 'dispatcher', 'admin'] as const)
        if (!(access as readonly string[]).includes(role))
          expect(refused(role, 403), role).toBe(true);
    },
  );
});
