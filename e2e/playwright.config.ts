import { defineConfig, devices } from '@playwright/test';

// The end-to-end suite of the demo (SDD 8.1): the pages on the browser mock, as in the MVP. Chrome, Firefox and Edge at 1366×768 (NFR-16).
const viewport = { width: 1366, height: 768 };
// It runs on the demo build (VITE_USE_MOCKS=true; SDD 8.4, AC-21), served by `vite preview`.
const baseURL = 'http://localhost:4173';

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  // Three browsers × axe-core checks are heavy: a few workers and a generous limit keep runs stable.
  workers: process.env.CI ? 2 : 3,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  forbidOnly: !!process.env.CI,
  // No retries: a test that fails once is a failed run.
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL, screenshot: 'only-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport } },
    { name: 'edge', use: { ...devices['Desktop Edge'], channel: 'msedge', viewport } },
  ],
  webServer: {
    command:
      'pnpm --filter @venzini/web build:demo && pnpm --filter @venzini/web preview:demo --port 4173 --strictPort',
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
  },
});
