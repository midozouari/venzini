import { describe, expect, it } from 'vitest';
import { PHASE_6_CASES, PHASE_6_STATUSES } from './phase-6';

// The guard of the plan parity table (P6-T5), as for Phase 4: no endpoint or status lost.
describe('Phase 6 parity table', () => {
  it.each(Object.entries(PHASE_6_STATUSES))(
    '%s has a case for each status',
    (endpoint, statuses) => {
      const covered = new Set<number>(
        PHASE_6_CASES.filter((c) => c.endpoint === endpoint).map((c) => c.expect.status),
      );
      expect([...covered].sort((a, b) => a - b)).toEqual([...statuses]);
    },
  );

  it('has listed endpoints only, unique names, and a code for every error', () => {
    for (const c of PHASE_6_CASES) {
      expect(Object.keys(PHASE_6_STATUSES)).toContain(c.endpoint);
      if (c.expect.status >= 400) expect(c.expect.code, c.name).toMatch(/^ERR-/);
      else expect(Object.keys(c.expect), c.name).toEqual(['status']);
    }
    const names = PHASE_6_CASES.map((c) => `${c.endpoint} ${c.name}`);
    expect(new Set(names).size).toBe(names.length);
  });
});
