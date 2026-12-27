import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Vitest for the API (decided in P1-T7 instead of the SDD's Jest: NestJS 12 is ES-module only, and Jest
// loads it only behind Node's --experimental-vm-modules flag). File names and folders follow SDD 8.1.
// SWC compiles the TypeScript with decorator metadata, which Nest's dependency injection needs.
export default defineConfig(({ mode }) => ({
  plugins: [
    swc.vite({
      // Also files with a query (Istanbul loads untested files as "file.ts?...&vitest-uncovered-coverage").
      include: /\.m?[jt]sx?(\?.*)?$/,
      jsc: {
        parser: { syntax: 'typescript', decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
        target: 'es2023',
      },
    }),
  ],
  test: {
    environment: 'node',
    projects: [
      // Unit tests: no database, no Docker (pnpm test). test/backtest holds the checks on the seeded
      // sample data, which src cannot import (P5-T3); test/ai the AI evaluation (SDD 8.1, P5-T7).
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['src/**/*.spec.ts', 'test/backtest/**/*.spec.ts', 'test/ai/**/*.spec.ts'],
          setupFiles: ['test/support/quiet-nest-logger.ts'],
        },
      },
      // API tests: Supertest against a real PostgreSQL, database venzini_test (pnpm test:api).
      {
        extends: true,
        test: {
          name: 'api',
          include: ['test/api/**/*.e2e-spec.ts'],
          globalSetup: ['test/support/prepare-test-db.ts'],
          // Each file opens about 11 connections and PostgreSQL has 100: more files at once get a 500.
          maxWorkers: 7,
          sequence: { groupOrder: 1 }, // after the unit tests in a coverage run: Vitest asks for it
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
      // P5-T4 speed measurement (pnpm perf:forecast, vitest --mode perf): only in that mode, so neither
      // pnpm test, pnpm test:api nor the coverage run ever includes it.
      ...(mode === 'perf'
        ? [
            {
              extends: true as const,
              test: {
                name: 'perf',
                include: ['test/perf/**/*.perf.ts'],
                globalSetup: ['test/support/prepare-test-db.ts'],
                testTimeout: 300_000,
                hookTimeout: 120_000,
              },
            },
          ]
        : []),
    ],
    // Istanbul (P2-T8). Gate: statements >= 80% and branches >= 70% over src, plus SDD 8.1 / NFR-28:
    // 80% lines on the engine modules. json-summary feeds the GitHub run summary
    // (scripts/coverage-summary.mjs); lcov feeds SonarQube Cloud (P3-T9, sonar-project.properties).
    coverage: {
      provider: 'istanbul',
      include: ['src/**/*.ts'],
      exclude: ['src/generated/**', 'src/types/**', 'src/**/*.spec.ts', 'src/testing/**'],
      reporter: [
        'text',
        'text-summary',
        'html',
        'json-summary',
        ['lcov', { projectRoot: '../..' }],
      ],
      reportsDirectory: 'coverage',
      thresholds: {
        statements: 80,
        branches: 70,
        'src/**/engine/**': { lines: 80 },
        // P6-T7: the whole routing module, engine and plan service (NFR-28).
        'src/routing/**': { lines: 80 },
      },
    },
  },
}));
