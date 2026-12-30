import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

export default defineConfig((env) =>
  mergeConfig(viteConfig(env), {
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
      // As in the API: the 5 seconds of Vitest are too short for the slow pages on a busy GitHub machine.
      testTimeout: 30_000,
      coverage: {
        provider: 'istanbul',
        include: ['src/**/*.{ts,tsx}'],
        // The mock is only in the demo; its high value would hide the one of the product.
        exclude: ['src/**/*.test.{ts,tsx}', 'src/test/**', 'src/**/*.d.ts', 'src/mocks/**'],
        reporter: ['text', 'text-summary', 'json-summary', ['lcov', { projectRoot: '../..' }]],
        reportsDirectory: 'coverage',
        // SDD 8.1 asks for 70% of lines. Statements and branches are the values measured (docs/quality-report.md):
        // they may rise, never fall.
        thresholds: { lines: 70, statements: 89, branches: 85 },
      },
    },
  }),
);
