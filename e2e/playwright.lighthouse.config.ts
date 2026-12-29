import { defineConfig, devices } from '@playwright/test';

// Lighthouse CI on four pages of the real Venzini: `pnpm lighthouse`, needs `pnpm db:up` (P8-T4).
export default defineConfig({
  testDir: './lighthouse',
  globalSetup: './real/run.ts',
  outputDir: './test-results/lighthouse-run',
  workers: 1,
  retries: 0,
  timeout: 300_000,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
