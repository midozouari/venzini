// One look at every main page of the real product: no error in the console, no wrong word about the demo, and
// a picture of each in test-results/shots.
import type { Page } from '@playwright/test';
import { enter, expect, menu, test } from './fixtures';

test.use({ file: 'pages' });

async function visit(page: Page, name: string, ready: () => Promise<void>) {
  await ready();
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.animate-pulse')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(/MVP|prototype|demo|mock/i);
  // The picture waits for the end of every fade.
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== 'running'),
  );
  await page.screenshot({ path: `test-results/shots/${name}.png` });
}

test('every page of the manager, the dispatcher and the admin', async ({ page }) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(e.message));

  await page.goto('/login');
  // GET /me answers 401 before a login: the browser itself writes that line.
  await visit(page, '01-login', () => expect(page.getByLabel('Login')).toBeVisible());
  await enter(page, 'sara.m');
  problems.length = 0;
  await visit(page, '02-network', () =>
    expect(page.getByRole('list', { name: 'Stockout alerts' })).toBeVisible(),
  );
  await menu(page, 'Forecasts').click();
  await visit(page, '03-forecast', () =>
    expect(page.getByRole('heading', { name: 'What drives this forecast' })).toBeVisible(),
  );
  await page.getByRole('link', { name: 'Totals' }).click();
  await visit(page, '04-totals', () =>
    expect(page.getByRole('region', { name: /forecast total/ })).toBeVisible(),
  );
  await menu(page, 'Delivery plan').click();
  await page.getByRole('button', { name: 'Generate plan' }).click();
  await visit(page, '05-planner', () =>
    expect(page.getByRole('region', { name: 'Route map' })).toBeVisible(),
  );
  await menu(page, 'Approvals').click();
  await visit(page, '06-approvals', () =>
    expect(page.getByRole('button', { name: 'Approve all' })).toBeVisible(),
  );
  await menu(page, 'Decision history').click();
  await visit(page, '07-history', () =>
    expect(page.getByRole('region', { name: 'Decisions' })).toBeVisible(),
  );
  await menu(page, 'Stations').click();
  await visit(page, '08-stations', () =>
    expect(page.getByRole('region', { name: 'Stations' })).toBeVisible(),
  );
  await page.getByRole('button', { name: 'Log out' }).click();
  await enter(page, 'karim.b');
  await visit(page, '09-resources', () =>
    expect(page.getByRole('region', { name: 'Tankers' })).toBeVisible(),
  );
  await page.goto('/resources/warehouse-forecast');
  await visit(page, '10-warehouse-forecast', () =>
    expect(page.getByRole('region', { name: /forecast total/ }).first()).toBeVisible(),
  );
  await page.getByRole('button', { name: 'Log out' }).click();
  await enter(page, 'nadia.a');
  await visit(page, '11-users', () =>
    expect(page.getByRole('region', { name: 'Users' })).toBeVisible(),
  );
  // The browser writes these itself: who is there (401 before a login), and a day without a plan (404).
  expect(problems.filter((p) => !/status of (401|404)/.test(p))).toEqual([]);
});
