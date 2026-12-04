// Unit tests of the sample-data generator. Coverage (P3-T9): measured for SonarQube Cloud (lcov) by
// pnpm test:cov at the root; no threshold, the generator is a development tool, not shipped code.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    coverage: {
      provider: 'istanbul',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/cli.ts', 'src/dataset/export-csv.ts'],
      // Paths from the repo root, as SonarQube Cloud reads them.
      reporter: ['text-summary', ['lcov', { projectRoot: '../..' }]],
      reportsDirectory: 'coverage',
    },
  },
});
