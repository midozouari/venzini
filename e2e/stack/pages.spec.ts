// Every page and every dialog of the delivered Venzini, behind nginx and its page policy: the browser must
// refuse nothing (fixture `refused`). It is also the way through the product that T8 asks for: log in, make a
// plan, approve a delivery, read the history.
import type { Page } from '@playwright/test';
import { menu } from '../real/fixtures';
import { expect, login, test } from './browser';
import { PAGES } from './stack';

/** Opens a dialog, checks that its own style was accepted (the page behind it stands still), closes it. */
async function look(page: Page, open: () => Promise<unknown>, close: string | RegExp = 'Close') {
  await open();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.body).overflow))
    .toBe('hidden');
  await dialog.getByRole('button', { name: close }).first().click();
  await expect(dialog).toHaveCount(0);
}
const press = (page: Page, name: string | RegExp) => () =>
  page.getByRole('button', { name }).first().click();

test('the dispatcher: resources, trips and the warehouse forecast', async ({ page }) => {
  await page.clock.install();
  await login(page, 'karim.b');
  const stock = page.getByRole('region', { name: 'Warehouse stock' }).getByRole('textbox').first();
  await stock.fill('61000');
  await look(page, press(page, 'Save resources'), 'Keep editing');
  await page.getByRole('button', { name: 'Save resources' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save resources' }).click();
  await expect(page.getByText(/^Saved as version/)).toBeVisible();

  // The idle warning, after 28 minutes without a move.
  await page.clock.fastForward('28:30');
  await look(page, async () => undefined, 'Stay signed in');

  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Previous day' }).click();
  await page
    .getByRole('navigation', { name: 'Resources views' })
    .getByRole('link', { name: 'Trips' })
    .click();
  await expect(page.getByRole('region', { name: 'Trips of 01 Nov 2026' })).toBeVisible();
  await look(page, press(page, 'Record departure'), 'Back');
  await look(page, press(page, 'Record return'), 'Back');
  await look(page, press(page, 'Cancel trip'), 'Keep the trip');

  await page.goto('/resources/warehouse-forecast');
  await expect(page.getByRole('region', { name: /forecast total/ }).first()).toBeVisible();
});

test('the manager: from the map to the history', async ({ page }) => {
  test.setTimeout(150_000);
  const tile = page.waitForRequest('https://tile.openstreetmap.org/**');
  await login(page, 'sara.m');
  // OpenStreetMap needs to know which site asks, and learns nothing more.
  expect(await (await tile).headerValue('referer')).toBe(`${PAGES}/`);
  await expect(page.locator('.leaflet-tile-loaded').first()).toBeVisible();
  await look(page, press(page, 'Show stock'));
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.locator('.leaflet-marker-icon').first().hover({ force: true });
  await page.getByRole('list', { name: 'Stockout alerts' }).getByRole('button').first().click();
  await page.getByRole('link', { name: 'Open forecast' }).click();

  await expect(page.getByRole('heading', { name: 'What drives this forecast' })).toBeVisible();
  await page.getByRole('button', { name: /Show as table/ }).click();
  await page.getByRole('button', { name: /Show all factors/ }).click();
  await page.getByRole('button', { name: /^Station: / }).click();
  await expect(page.getByRole('option').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Totals' }).click();
  await expect(page.getByRole('region', { name: /forecast total/ })).toBeVisible();

  await menu(page, 'Delivery plan').click();
  await page.getByRole('button', { name: 'Generate plan' }).click();
  await expect(page.getByRole('region', { name: 'Routes' })).toBeVisible({ timeout: 30_000 });
  // The arrows of the routes are turned by a style that the policy would refuse in HTML.
  const arrow = page.locator('.vz-arrow').first();
  await expect(arrow).toBeAttached();
  expect(await arrow.evaluate((e) => (e as HTMLElement).style.transform)).toMatch(/^rotate\(/);
  await look(page, press(page, /^Good to know/));
  const routes = page.getByRole('region', { name: 'Routes' });
  const card = routes.getByRole('listitem').getByRole('button').first();
  if ((await card.getAttribute('aria-expanded')) !== 'true') await card.click();
  await routes
    .getByRole('button', { name: /· ST\d+/ })
    .first()
    .click();
  await look(page, press(page, /^Edit quantity /), 'Back');
  await look(page, press(page, /^Move .* to another tanker/), 'Back');
  const risks = page.getByRole('button', { name: /^Show all \d+ risks/ });
  if (await risks.count()) await look(page, () => risks.first().click());
  await routes
    .getByRole('button', { name: /^Move .* (up|down)$/ })
    .and(page.locator(':enabled'))
    .first()
    .click();
  await look(page, press(page, 'Reset to optimal'), 'Keep my changes');
  await page.reload();
  await expect(routes).toBeVisible();

  await menu(page, 'Approvals').click();
  await look(page, press(page, /^Reject ST/), 'Back');
  await look(page, press(page, 'Reject all'), 'Back');
  await page
    .getByRole('button', { name: /^Approve ST/ })
    .first()
    .click();
  await expect(page.getByText(/^ST\d+ approved\.$/)).toBeVisible();
  await look(page, press(page, 'Approve all'), 'Back');

  await menu(page, 'Decision history').click();
  await page.getByRole('row').filter({ hasText: 'Approved' }).first().getByRole('link').click();
  await look(page, async () => undefined);

  await menu(page, 'Stations').click();
  await look(page, press(page, 'New station'), 'Back');
  await look(page, press(page, /^Edit ST/), 'Back');
  await look(page, press(page, /^Deactivate ST/), 'Back');
});

test('the administrator, and an address that does not exist', async ({ page }) => {
  await login(page, 'nadia.a');
  await expect(page.getByRole('region', { name: 'Users' })).toBeVisible();
  await look(page, press(page, 'New user'), 'Back');
  await look(page, press(page, /^Edit /), 'Back');
  await look(page, press(page, /^Deactivate /), 'Back');
  await page.goto('/no/such/page');
  await expect(page.getByRole('main')).toBeVisible();
});
