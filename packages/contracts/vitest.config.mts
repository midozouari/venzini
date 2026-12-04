// Unit tests of the contracts package. Coverage (P2-T10): the engine gate of SDD 8.1 / NFR-28 (80% lines)
// also covers ALG-09, which lives here so the API and the sample-data generator share one
// implementation (SDD deviation, docs/sdd-deviations.md). Run by pnpm test:cov at the root.
// P3-T9: coverage is measured on every source file (lcov for SonarQube Cloud); the gate stays on ALG-09.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'istanbul',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts'],
      reporter: ['text', 'text-summary', 'json-summary', ['lcov', { projectRoot: '../..' }]],
      reportsDirectory: 'coverage',
      thresholds: { 'src/road-distance.ts': { lines: 80 } },
    },
  },
});
