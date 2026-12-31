import { describe, expect, it } from 'vitest';
import { PARITY_STATUSES, PHASE_4_CASES, type ParityEndpoint } from './phase-4';

// The guard of the shared parity table (P4-T6): it cannot silently lose an endpoint or a status.
describe('Phase 4 parity table', () => {
  it.each(Object.entries(PARITY_STATUSES))(
    '%s has a case for each status it can return',
    (endpoint, statuses) => {
      const covered = new Set(
        PHASE_4_CASES.filter((c) => c.endpoint === endpoint).map((c) => c.expect.status),
      );
      expect([...covered].sort((a, b) => a - b)).toEqual([...statuses]);
    },
  );

  it('has no case for an endpoint outside the list, and unique names per endpoint', () => {
    const endpoints = Object.keys(PARITY_STATUSES) as ParityEndpoint[];
    for (const c of PHASE_4_CASES) expect(endpoints).toContain(c.endpoint);
    const names = PHASE_4_CASES.map((c) => `${c.endpoint} ${c.name}`);
    expect(new Set(names).size).toBe(names.length);
  });

  it('gives every error a code, and every 200 no code or field', () => {
    for (const c of PHASE_4_CASES) {
      if (c.expect.status === 200) expect(c.expect, c.name).toEqual({ status: 200 });
      else expect(c.expect.code, c.name).toMatch(/^ERR-/);
    }
  });
});
