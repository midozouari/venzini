// AC-18 on the real API: axe on every page and every dialog, with no violation of any level (WCAG 2.1 AA),
// and the risk levels without colors (TC-ACC-01).
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { enter, expect, login, madePlan, menu, still, test } from './fixtures';

async function clean(page: Page) {
  await still(page);
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(
    violations.map(
      (v) => `${v.impact} ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
    ),
  ).toEqual([]);
}

/** Opens a dialog with a click, checks it, closes it with Escape: the focus goes back to the button. */
async function dialog(page: Page, name: string | RegExp, change?: () => Promise<void>) {
  const button = page.getByRole('button', { name }).first();
  await button.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await change?.();
  await clean(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(button).toBeFocused();
}

test('axe: the login page, its errors, and an address without access', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
  await clean(page);
  await login(page, 'karim.b', 'a-wrong-password');
  await expect(page.getByRole('alert')).toBeVisible();
  await clean(page);
  await enter(page, 'karim.b');
  await page.goto('/network');
  await expect(page.getByText("You don't have access to this page.")).toBeVisible();
  await clean(page);
  await page.goto('/no/such/page');
  await expect(page.getByRole('main')).toBeVisible();
  await clean(page);
});

test('axe: network, forecast and totals', async ({ page }) => {
  await enter(page, 'sara.m');
  await expect(page.getByRole('list', { name: 'Stockout alerts' })).toBeVisible();
  await clean(page);
  await dialog(page, 'Show stock');
  await page.locator('.leaflet-marker-icon[title*="(ST005)"]').click();
  await expect(page.getByRole('main')).toContainText('ST005');
  await clean(page);

  await page.goto('/forecast?station=ST005');
  await expect(page.getByRole('heading', { name: 'What drives this forecast' })).toBeVisible();
  await clean(page);
  await page.getByRole('button', { name: 'Show as table' }).first().click();
  await expect(page.getByRole('table').first()).toBeVisible();
  await clean(page);
  await page.getByRole('button', { name: /^Station:/ }).click();
  await expect(page.getByPlaceholder('Search by ID, name or region')).toBeFocused();
  await clean(page);
  await page.keyboard.press('Escape');

  await page.getByRole('link', { name: 'Totals' }).click();
  await expect(page.getByRole('region', { name: /forecast total/ }).first()).toBeVisible();
  await clean(page);
  await page.getByRole('radio', { name: 'By warehouse' }).click();
  await expect(page.getByRole('region', { name: /Rives Depot/ })).toBeVisible();
  await clean(page);
});

test('axe: resources, trips and the warehouse forecast', async ({ page }) => {
  await enter(page, 'karim.b');
  await expect(page.getByRole('region', { name: 'Tankers' })).toBeVisible();
  await clean(page);
  await page.getByRole('switch').first().click();
  await dialog(page, 'Save resources');
  await page.goto('/resources/warehouse-forecast');
  await expect(page.getByRole('region', { name: /forecast total/ }).first()).toBeVisible();
  await clean(page);

  await menu(page, 'Resources').click();
  await page.getByRole('button', { name: 'Previous day' }).click();
  await page.getByRole('button', { name: 'Previous day' }).click();
  await page.getByRole('link', { name: 'Trips' }).last().click();
  await expect(page.getByRole('region', { name: 'Trips of 01 Nov 2026' })).toBeVisible();
  await clean(page);
  await dialog(page, 'Record departure');
  await dialog(page, 'Record return');
  await dialog(page, 'Cancel trip', async () => {
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel trip' }).click();
    await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  });
});

test('axe: the delivery plan, before and after a risk', async ({ page }) => {
  await enter(page, 'sara.m');
  await menu(page, 'Delivery plan').click();
  await expect(page.getByRole('button', { name: 'Generate plan' })).toBeVisible();
  await clean(page);
  await page.getByRole('button', { name: 'Generate plan' }).click();
  await expect(page.getByRole('region', { name: 'Routes' })).toBeVisible();
  await page.goto('/planner?station=ST012');
  await expect(page.locator('.vz-stop').first()).toBeVisible();
  await clean(page);
  await dialog(page, /^Good to know/);
  await dialog(page, /^Move .*\(ST012\) to another tanker/);
  await dialog(page, /^Edit quantity .*ST012/, async () => {
    await page.getByRole('dialog').getByLabel('Litres').fill('999999');
    await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  });

  await page.getByRole('button', { name: /^Move .*\(ST012\) to another tanker/ }).click();
  await page.getByRole('dialog').getByRole('radio', { name: /T-02/ }).check();
  await page.getByRole('dialog').getByRole('button', { name: 'Move to T-02' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Approval is blocked.' })).toBeVisible();
  await expect(page.getByText('Recalculating…')).toHaveCount(0);
  await clean(page);
  await dialog(page, /^Show all \d+ risks/);
  await dialog(page, 'Reset to optimal');
  await menu(page, 'Approvals').click();
  await expect(page.getByRole('button', { name: 'Approve all' })).toBeDisabled();
  await clean(page);
});

test('axe: approvals, the decided day and the history', async ({ page }) => {
  await enter(page, 'sara.m');
  await madePlan(page);
  await page.goto('/approvals');
  await expect(page.getByRole('button', { name: 'Approve all' })).toBeEnabled();
  await clean(page);
  await dialog(page, /^Reject ST/);
  await dialog(page, 'Reject all');
  await dialog(page, 'Approve all');
  await page.getByRole('button', { name: 'Approve all' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve all' }).click();
  await expect(page.getByText(/^Plan for 03 Nov 2026 decided/)).toBeVisible();
  await clean(page);

  await menu(page, 'Decision history').click();
  await expect(page.getByRole('region', { name: 'Decisions' })).toBeVisible();
  await clean(page);
  await page.getByRole('row').filter({ hasText: 'Approved' }).first().getByRole('link').click();
  await expect(page.getByRole('dialog')).toContainText('Original recommendation');
  await page.getByText('Input versions').click();
  await clean(page);
});

test('axe: users and stations, with their dialogs', async ({ page }) => {
  await enter(page, 'nadia.a');
  await expect(page.getByRole('region', { name: 'Users' })).toBeVisible();
  await clean(page);
  await dialog(page, 'New user', async () => {
    await page.getByRole('dialog').getByRole('button', { name: 'Create user' }).click();
    await expect(page.getByText('Full name is required.')).toBeVisible();
  });
  await dialog(page, /^Edit /);
  await dialog(page, /^Deactivate /);
  await menu(page, 'Stations').click();
  await expect(page.getByRole('region', { name: 'Stations' })).toBeVisible();
  await clean(page);
  await dialog(page, 'New station', async () => {
    await page.getByRole('dialog').getByRole('button', { name: 'Create station' }).click();
    await expect(page.getByRole('dialog').locator('.text-risk-high').first()).toBeVisible();
  });
  await dialog(page, /^Edit ST/);
  await dialog(page, /^Deactivate ST/);
});

test('axe: the warning before the end of an idle session', async ({ page }) => {
  await page.clock.install();
  await enter(page, 'sara.m');
  await expect(page.getByRole('list', { name: 'Stockout alerts' })).toBeVisible();
  // The clock of the page jumps: nobody waits 28 minutes.
  await page.clock.fastForward('28:10');
  const stay = page.getByRole('dialog').getByRole('button', { name: 'Stay signed in' });
  await expect(stay).toBeVisible();
  await clean(page);
  await stay.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Stockout alerts' })).toBeVisible();
});

test.describe('axe: a day that cannot all be served', () => {
  test.use({ scenario: 'SC-02' });
  test('the reason of a station without a delivery', async ({ page }) => {
    await enter(page, 'sara.m');
    await madePlan(page);
    await page.goto('/planner');
    await expect(page.getByText(/ST011/).first()).toBeVisible();
    await clean(page);
    await page.goto('/approvals');
    await expect(page.getByRole('region', { name: 'Not served today' })).toContainText('ST011');
    await clean(page);
  });
});

test('TC-ACC-01: without colors, every risk level keeps its own word and its own icon', async ({
  page,
}) => {
  await enter(page, 'sara.m');
  await expect(page.locator('.leaflet-marker-icon .vz-marker').first()).toBeVisible();
  await page.addStyleTag({ content: 'html { filter: grayscale(1); }' });
  // On the map: one drawing per level, and the level in words for each marker and in the legend.
  const markers = await page.locator('.leaflet-marker-icon:has(.vz-marker)').evaluateAll((all) =>
    all.map((m) => ({
      level: /, (.*)$/.exec(m.getAttribute('title')!)![1]!,
      drawing: m.querySelector('svg')!.innerHTML,
    })),
  );
  const drawings = new Map<string, Set<string>>();
  for (const m of markers)
    drawings.set(m.level, (drawings.get(m.level) ?? new Set()).add(m.drawing));
  expect([...drawings.keys()].sort((a, b) => a.localeCompare(b))).toEqual([
    'high risk',
    'low risk',
    'medium risk',
    'no data',
  ]);
  expect([...drawings.values()].map((d) => d.size)).toEqual([1, 1, 1, 1]);
  expect(new Set([...drawings.values()].flatMap((d) => [...d])).size).toBe(4);
  await page.screenshot({ path: 'test-results/shots/grayscale-network.png' });

  // In the approvals: the word in full, and one icon per word.
  await madePlan(page);
  await page.goto('/approvals');
  await expect(page.getByRole('button', { name: 'Approve all' })).toBeEnabled();
  await page.addStyleTag({ content: 'html { filter: grayscale(1); }' });
  const badges = await page.locator('span:has(> svg)').evaluateAll((all) =>
    all
      .map((b) => ({
        word: b.textContent!.split(' · ')[0]!.trim(),
        icon: b.querySelector('svg')!.innerHTML,
      }))
      .filter((b) => ['High', 'Medium', 'Low'].includes(b.word)),
  );
  const icons = new Map<string, Set<string>>();
  for (const b of badges) icons.set(b.word, (icons.get(b.word) ?? new Set()).add(b.icon));
  expect([...icons.keys()].sort((a, b) => a.localeCompare(b))).toEqual(['High', 'Low', 'Medium']);
  expect(new Set([...icons.values()].flatMap((d) => [...d])).size).toBe(3);
  await still(page);
  await page.screenshot({ path: 'test-results/shots/grayscale-approvals.png' });
});
