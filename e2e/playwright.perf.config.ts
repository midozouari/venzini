import { defineConfig, devices } from '@playwright/test';
import { SECURE_PAGES } from './stack/stack';

// The speed as a user sees it (P8-T5, TC-PERF-01 to 03), on the containers that `perf/run.sh pages` has started.
// Measured and reported, one after the other; only a page that does not work fails.
export default defineConfig({
  testDir: './perf',
  outputDir: './test-results/perf',
  workers: 1,
  timeout: 900_000,
  expect: { timeout: 30_000 },
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1366, height: 768 },
    baseURL: SECURE_PAGES,
    ignoreHTTPSErrors: true,
    actionTimeout: 30_000,
    screenshot: 'only-on-failure',
  },
});
