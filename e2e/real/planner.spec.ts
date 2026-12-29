// UI-05 Planner on the real API (UC-05, UC-06): the stops are taken from the answer, never written here.
import type { PlanView } from '@venzini/contracts';
import type { Page } from '@playwright/test';
import { answerTo, enter, expect, login, madePlan, menu, test } from './fixtures';

const routes = (page: Page) => page.getByRole('region', { name: 'Routes' });
const plans = `SELECT count(*)::int AS n FROM plan WHERE delivery_day = '2026-11-03'`;
/** A route with 2 stops or more, and its second stop. */
const pick = (view: PlanView) => {
  const route = view.routes.find((r) => r.stops.length >= 2)!;
  return { route, stop: route.stops[1]! };
};
/** The planner of a manager who has just made the plan of the day. */
const open = async (page: Page) => {
  await enter(page, 'sara.m');
  await madePlan(page);
  const view = await answerTo<PlanView>(page, '/plans?day=', () => page.goto('/planner'));
  await expect(routes(page)).toBeVisible();
  return view;
};

test('a double click makes one plan, and a reload keeps it', async ({ page, venzini }) => {
  await login(page, 'sara.m');
  await menu(page, 'Delivery plan').click();
  await expect(page.getByRole('heading', { name: 'No plan for 03 Nov 2026 yet' })).toBeVisible();
  await page.getByRole('button', { name: 'Generate plan' }).dblclick();
  await expect(routes(page)).toBeVisible({ timeout: 30_000 });
  expect(await venzini.sql(plans)).toEqual([{ n: 1 }]);
  const again = await answerTo<PlanView>(page, '/plans?day=', () => page.reload());
  await expect(routes(page)).toContainText(`${again.routes.length} routes`);
  for (const u of again.unserved.filter((x) => !x.reason.startsWith('Not')))
    await expect(page.getByRole('region', { name: 'Not served today' })).toContainText(u.reason);
});

test('reorder, move and reset: every edit gives new IDs, and the page follows', async ({
  page,
}) => {
  const before = pick(await open(page));
  const name = `${before.stop.station_name} (${before.stop.station_id})`;
  const card = routes(page).getByRole('listitem', {
    name: new RegExp(`^${before.route.tanker_id}, `),
  });
  if ((await card.getByRole('button').first().getAttribute('aria-expanded')) !== 'true')
    await card.getByRole('button').first().click();
  const after = await answerTo<PlanView>(page, '/edits', () =>
    page.getByRole('button', { name: `Move ${name} up` }).dblclick(),
  );
  const moved = after.routes
    .flatMap((r) => r.stops)
    .find((s) => s.station_id === before.stop.station_id)!;
  expect(moved.stop_order).toBe(1);
  expect(moved.stop_id).not.toBe(before.stop.stop_id);
  await expect(page.getByText('Recalculating…')).toHaveCount(0);
  // The card stays open, though its route has a new ID, and the next edit uses the new IDs.
  await expect(page.getByRole('button', { name: `Move ${name} up` })).toBeDisabled();
  await answerTo<PlanView>(page, '/edits', () =>
    page.getByRole('button', { name: `Move ${name} down` }).click(),
  );
  await answerTo<PlanView>(page, '/edits', () =>
    page.getByRole('button', { name: `Move ${name} up` }).click(),
  );
  await expect(page.getByRole('region', { name: 'Impact of your changes' })).toContainText(
    'Optimal $',
  );
  await expect(page.getByText('Recalculating…')).toHaveCount(0);
  await page.goto(`/planner?station=${before.stop.station_id}`);
  await expect(page.getByRole('button', { name: `Move ${name} up` })).toBeDisabled();

  await page.getByRole('button', { name: 'Reset to optimal' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reset to optimal' }).click();
  await expect(page.getByText('Optimal plan, no changes')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Optimal plan, no changes')).toBeVisible();
});

test('a quantity: over the limit, API stopped, then saved', async ({ page, venzini }) => {
  const { stop } = pick(await open(page));
  await page.goto(`/planner?station=${stop.station_id}`);
  const quantity = stop.quantities.find((q) => q.final_l > 1000)!;
  const box = page.getByRole('dialog').getByLabel('Litres');
  const openQuantity = () =>
    page
      .getByRole('button', { name: new RegExp(`^Edit quantity .*${stop.station_id}`) })
      .first()
      .click();
  await openQuantity();
  await expect(page.getByRole('dialog').getByText(/^Max/)).toBeVisible();
  await box.fill('999999');
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save quantity' })).toBeDisabled();
  const less = String(quantity.final_l - 1000);
  await box.fill(less);
  await venzini.stopApi();
  await page.getByRole('button', { name: 'Save quantity' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText(
    'Venzini could not be reached. Please try again.',
  );
  await expect(box).toHaveValue(less);
  // Closed: its refusal does not stay on the page.
  await page.getByRole('dialog').getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await venzini.startApi();
  await openQuantity();
  await box.fill(less);
  await page.getByRole('button', { name: 'Save quantity' }).click();
  await expect(page.getByText(/New optimal plan made with the changed quantity/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/\(recommended /).first()).toBeVisible();
});

test('good to know, and a day without resources', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: /^Good to know/ }).click();
  await expect(page.getByRole('dialog')).toContainText('Data unavailable for ST017');
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByText(/Hours to stockout are counted/)).toHaveCount(0);

  await page.getByRole('button', { name: 'Next day' }).click();
  await page.getByRole('button', { name: 'Generate plan' }).click();
  // No resources for that day: the reason is said, and the page stays usable.
  await expect(page.getByRole('alert')).toBeVisible();
});
