import { defineConfig, devices } from '@playwright/test';
import { PAGES } from './stack/stack';

// Venzini as it is delivered (P8-T3, P8-T8): `pnpm e2e:stack` builds the images, starts the whole stack from
// nothing and tests it from outside, through nginx. It has its own name, database, ports and passwords
// (stack/test.env) and is removed at the end, so the data on this computer is never touched. CI runs it in
// Chrome. The tests share one database and one login limit: one after the other, in the order of the files.
const wide = { viewport: { width: 1366, height: 768 } };
export default defineConfig({
  testDir: './stack',
  globalSetup: './stack/start.ts',
  outputDir: './test-results/stack',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: {
    baseURL: PAGES,
    // The certificate is home-made, so no browser knows who signed it.
    ignoreHTTPSErrors: true,
    actionTimeout: 10_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], ...wide } },
    // The login alone, where browsers differ (the Secure cookie on http://localhost).
    {
      name: 'firefox',
      testMatch: 'login.spec.ts',
      use: { ...devices['Desktop Firefox'], ...wide },
    },
    {
      name: 'edge',
      testMatch: 'login.spec.ts',
      use: { ...devices['Desktop Edge'], channel: 'msedge', ...wide },
    },
  ],
});
