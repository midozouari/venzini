import { describe, expect, it } from 'vitest';
import { PHASE_8_CASES, PHASE_8_STATUSES } from './phase-8';

// The guard of the parity table of the other ten endpoints (P8-T1), as for Phase 4: no endpoint or status lost.
describe('Phase 8 parity table', () => {
  it.each(Object.entries(PHASE_8_STATUSES))(
    '%s has a case for each status',
    (endpoint, statuses) => {
      const covered = new Set<number>(
        PHASE_8_CASES.filter((c) => c.endpoint === endpoint).map((c) => c.expect.status),
      );
      expect([...covered].sort((a, b) => a - b)).toEqual([...statuses]);
    },
  );

  it('has listed endpoints only, unique names, and a code for every error', () => {
    for (const c of PHASE_8_CASES) {
      expect(Object.keys(PHASE_8_STATUSES)).toContain(c.endpoint);
      if (c.expect.status >= 400) expect(c.expect.code, c.name).toMatch(/^(ERR|WARN)-/);
      else expect(Object.keys(c.expect), c.name).toEqual(['status']);
    }
    const names = PHASE_8_CASES.map((c) => `${c.endpoint} ${c.name}`);
    expect(new Set(names).size).toBe(names.length);
  });
});
