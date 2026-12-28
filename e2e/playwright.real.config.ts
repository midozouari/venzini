import { defineConfig, devices } from '@playwright/test';

// The browser tests on the real API (P8-T2): `pnpm e2e:real`, needs `pnpm db:up`. Each test file has its own
// API process and its own database schema (real/fixtures.ts), so the dev data is never touched. The full
// suite, in three browsers and in CI, comes with P8-T4.
export default defineConfig({
  testDir: './real',
  globalSetup: './real/build.ts',
  outputDir: './test-results/real',
  // The tests of one file tell one story on one database, in order; the files run beside each other.
  fullyParallel: false,
  workers: 2,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: { actionTimeout: 10_000, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 768 } },
    },
  ],
});
