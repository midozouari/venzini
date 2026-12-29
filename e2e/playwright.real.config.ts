import { defineConfig, devices } from '@playwright/test';

// The browser tests on the real API (P8-T4): `pnpm e2e:real`, needs `pnpm db:up`. Each test has its own API
// process and its own copy of the database (real/fixtures.ts), so the dev data is never touched and no test
// needs another one. Chrome, Firefox and Edge at 1366×768 (NFR-16).
// No retries: a test that fails once is a failed run.
const viewport = { width: 1366, height: 768 };

export default defineConfig({
  testDir: './real',
  globalSetup: './real/run.ts',
  outputDir: './test-results/real',
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  // A failure keeps its picture and a description of the page. Traces double the time of the suite:
  // `pnpm e2e:real --trace retain-on-failure` when one is needed.
  use: { actionTimeout: 10_000, screenshot: 'only-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport } },
    { name: 'edge', use: { ...devices['Desktop Edge'], channel: 'msedge', viewport } },
  ],
});
