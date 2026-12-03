// Unit tests of the contracts package. Coverage (P2-T10): the engine gate of SDD 8.1 / NFR-28 (80% lines)
// also covers ALG-09, which lives here so the API and the sample-data generator share one
// implementation (SDD deviation, docs/sdd-deviations.md). Run by pnpm test:cov at the root.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'istanbul',
      include: ['src/road-distance.ts'],
      reporter: ['text', 'text-summary', 'json-summary'],
      reportsDirectory: 'coverage',
      thresholds: { 'src/road-distance.ts': { lines: 80 } },
    },
  },
});
