import { describe, expect, it } from 'vitest';
import { PHASE_7_CASES, PHASE_7_STATUSES } from './phase-7';

// The guard of the parity table of the edits (P7), as for Phase 4: no endpoint or status lost.
describe('Phase 7 parity table', () => {
  it.each(Object.entries(PHASE_7_STATUSES))(
    '%s has a case for each status',
    (endpoint, statuses) => {
      const covered = new Set<number>(
        PHASE_7_CASES.filter((c) => c.endpoint === endpoint).map((c) => c.expect.status),
      );
      expect([...covered].sort((a, b) => a - b)).toEqual([...statuses]);
    },
  );

  it('has listed endpoints only, unique names, and a code for every error', () => {
    for (const c of PHASE_7_CASES) {
      expect(Object.keys(PHASE_7_STATUSES)).toContain(c.endpoint);
      if (c.expect.status >= 400) expect(c.expect.code, c.name).toMatch(/^(ERR|WARN)-/);
      else expect(Object.keys(c.expect), c.name).toEqual(['status']);
    }
    const names = PHASE_7_CASES.map((c) => `${c.endpoint} ${c.name}`);
    expect(new Set(names).size).toBe(names.length);
  });
});
