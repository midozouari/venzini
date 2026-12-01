import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Vitest for the API (decided in P1-T7 instead of the SDD's Jest: NestJS 12 is ES-module only, and Jest
// loads it only behind Node's --experimental-vm-modules flag). File names and folders follow SDD 8.1.
// SWC compiles the TypeScript with decorator metadata, which Nest's dependency injection needs.
export default defineConfig({
  plugins: [
    swc.vite({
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
      // Unit tests: no database, no Docker (pnpm test).
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['src/**/*.spec.ts'],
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
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
    // Reported only for now; the 80% gate comes in Phase 5 (SDD 8.1, NFR-28). json-summary feeds the
    // GitHub run summary in CI (scripts/coverage-summary.mjs).
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/generated/**', 'src/types/**', 'src/**/*.spec.ts'],
      reporter: ['text', 'text-summary', 'html', 'json-summary'],
      reportsDirectory: 'coverage',
    },
  },
});
