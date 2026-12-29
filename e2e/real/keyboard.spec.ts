// UC-03 to UC-07 with the keyboard alone on the real API (AC-18, NFR-10): no mouse, and the focus is always
// on something that shows it. The keys are those of a person: Tab, Shift+Tab, arrows, Space, Enter, Escape.
import type { Locator, Page } from '@playwright/test';
import type { PlanView } from '@venzini/contracts';
import { answerTo, DAY, expect, madePlan, PASSWORD, planNow, still, test } from './fixtures';

/** Tab until the focus is on `target`; every stop on the way must show its focus. */
async function tabTo(page: Page, target: Locator, key = 'Tab') {
  for (let i = 0; i < 150; i++) {
    await page.keyboard.press(key);
    const shown = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return true;
      const ring = (e: Element) => {
        const s = getComputedStyle(e);
        return (s.outlineStyle !== 'none' && s.outlineWidth !== '0px') || s.boxShadow !== 'none';
      };
      return ring(el) || (el.parentElement !== null && ring(el.parentElement));
    });
    expect(shown, await page.evaluate(() => document.activeElement!.outerHTML.slice(0, 160))).toBe(
      true,
    );
    if (await target.evaluate((el) => el === document.activeElement)) return;
  }
  throw new Error(`The keyboard never reaches ${target}`);
}

/** The login page, by keyboard too. */
async function enterByKeyboard(page: Page, who: string) {
  await page.goto('/login');
  await expect(page.getByLabel('Login')).toBeVisible();
  if (!(await page.getByLabel('Login').evaluate((el) => el === document.activeElement)))
    await tabTo(page, page.getByLabel('Login'));
  await page.keyboard.type(who);
  await tabTo(page, page.getByLabel('Password', { exact: true }));
  await page.keyboard.type(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
}

const entry = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true });

/** To a page, by its entry in the menu. */
async function go(page: Page, name: string) {
  await tabTo(page, entry(page, name));
  await page.keyboard.press('Enter');
}

test('UC-03: a station of the network, its risk and its forecast', async ({ page }) => {
  await enterByKeyboard(page, 'sara.m');
  const alert = page.getByRole('list', { name: 'Stockout alerts' }).getByRole('button').first();
  await expect(alert).toBeVisible();
  const station = /ST\d+/.exec((await alert.textContent())!)![0];
  await tabTo(page, alert);
  await page.keyboard.press('Enter');
  const link = page.getByRole('link', { name: 'Open forecast' });
  await expect(page.getByRole('main')).toContainText(station);
  await tabTo(page, link);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`station=${station}`));
});

test('UC-04: the forecast of another station and fuel, as a table', async ({ page }) => {
  await enterByKeyboard(page, 'sara.m');
  await expect(page.getByRole('list', { name: 'Stockout alerts' })).toBeVisible();
  await go(page, 'Forecasts');
  const picker = page.getByRole('button', { name: /^Station:/ });
  await expect(picker).toBeVisible();
  await tabTo(page, picker);
  await page.keyboard.press('Enter');
  await expect(page.getByPlaceholder('Search by ID, name or region')).toBeFocused();
  await page.keyboard.type('ST005');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/station=ST005/);
  await expect(picker).toBeFocused();
  const other = page
    .getByRole('radiogroup', { name: 'Fuel type' })
    .getByRole('radio', { checked: false });
  await expect(other).toHaveCount(1);
  await tabTo(page, other);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/fuel=/);
  const table = page.getByRole('button', { name: 'Show as table' });
  await expect(table).toBeVisible();
  await tabTo(page, table);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('table')).toBeVisible();
});

test('UC-05 and UC-06: the plan made, a stop dragged and moved, a quantity changed, all reset', async ({
  page,
}) => {
  await enterByKeyboard(page, 'sara.m');
  await expect(page.getByRole('list', { name: 'Stockout alerts' })).toBeVisible();
  await go(page, 'Delivery plan');
  const make = page.getByRole('button', { name: 'Generate plan' });
  await expect(make).toBeVisible();
  await tabTo(page, make);
  const plan = await answerTo<PlanView>(page, '/plans', () => page.keyboard.press('Enter'));
  const [first, second] = plan.routes[0]!.stops;
  const named = (s: typeof first) => `${s!.station_name} (${s!.station_id})`;
  const handle = page.getByRole('button', { name: `Drag ${named(second)} to reorder or move it` });

  // Dragged by keyboard: Space lifts it, the arrow moves it, Space drops it.
  await expect(handle).toBeVisible();
  await tabTo(page, handle);
  // Lifted when the list stands still, as a person does: its places are measured at that moment.
  await still(page);
  await page.keyboard.press('Space');
  await expect(
    page.getByRole('region', { name: 'Routes' }).getByText(new RegExp(`· ${second!.station_id}$`)),
  ).toHaveCount(2);
  const said = page.locator('[id^="DndLiveRegion"]');
  await expect(said).toContainText(`over droppable area ${second!.stop_id}`);
  await page.keyboard.press('ArrowUp');
  await expect(said).toContainText(`over droppable area ${first!.stop_id}`);
  const dragged = await answerTo<PlanView>(page, '/edits', () => page.keyboard.press('Space'));
  const order = (v: PlanView, station: string) =>
    v.routes.flatMap((r) => r.stops).find((s) => s.station_id === station)!.stop_order;
  expect(order(dragged, second!.station_id)).toBe(1);
  await expect(page.getByText('Recalculating…')).toHaveCount(0);

  // Moved with its button, to another tanker.
  const move = page.getByRole('button', { name: `Move ${named(first)} to another tanker` });
  await tabTo(page, move);
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await tabTo(page, dialog.getByRole('radio').first());
  await page.keyboard.press('Space');
  const submit = dialog.getByRole('button', { name: /^Move to T-/ });
  await tabTo(page, submit);
  const moved = await answerTo<PlanView>(page, '/edits', () => page.keyboard.press('Enter'));
  expect(
    moved.routes.find((r) => r.stops.some((s) => s.station_id === first!.station_id))!.route_id,
  ).not.toBe(plan.routes[0]!.route_id);
  await expect(page.getByText('Recalculating…')).toHaveCount(0);

  // Everything back.
  const reset = page.getByRole('button', { name: 'Reset to optimal' });
  await tabTo(page, reset);
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await tabTo(page, dialog.getByRole('button', { name: 'Reset to optimal' }));
  await page.keyboard.press('Enter');
  await expect(page.getByText('Optimal plan, no changes')).toBeVisible();

  // A lower quantity.
  const stop = page.getByRole('button', { name: new RegExp(`· ${second!.station_id}`) }).first();
  await tabTo(page, stop);
  if ((await stop.getAttribute('aria-expanded')) !== 'true') await page.keyboard.press('Enter');
  const edit = page
    .getByRole('button', { name: new RegExp(`^Edit quantity .*${second!.station_id}`) })
    .first();
  await expect(edit).toBeVisible();
  await tabTo(page, edit);
  await page.keyboard.press('Enter');
  const box = dialog.getByLabel('Litres');
  await expect(box).toBeVisible();
  if (!(await box.evaluate((el) => el === document.activeElement))) await tabTo(page, box);
  const before = Number((await box.inputValue()).replace(/\D/g, ''));
  await page.keyboard.press('Control+a');
  await page.keyboard.type(String(before - 1000));
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(/New optimal plan made with the changed quantity/)).toBeVisible();
  await page.reload();
  const kept = (await planNow(page)).routes.flatMap((r) => r.stops);
  expect(kept.flatMap((s) => s.quantities).map((q) => q.final_l)).toContain(before - 1000);
});

test('UC-07: one approval, one rejection with a note, then all the rest', async ({
  page,
  venzini,
}) => {
  await enterByKeyboard(page, 'sara.m');
  await expect(page.getByRole('list', { name: 'Stockout alerts' })).toBeVisible();
  const plan = await madePlan(page);
  await page.goto('/approvals');
  const [a, b] = plan.routes[0]!.stops;
  const approve = page.getByRole('button', { name: `Approve ${a!.station_id}`, exact: true });
  await expect(approve).toBeVisible();
  await tabTo(page, approve);
  await page.keyboard.press('Enter');
  await expect(page.getByText(`${a!.station_id} approved.`)).toBeVisible();

  const dialog = page.getByRole('dialog');
  await tabTo(page, page.getByRole('button', { name: `Reject ${b!.station_id}`, exact: true }));
  await page.keyboard.press('Enter');
  await tabTo(page, dialog.getByLabel('Note (optional)'));
  await page.keyboard.type('Typed with the keyboard');
  await tabTo(page, dialog.getByRole('button', { name: `Reject ${b!.station_id}` }));
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Not served today' })).toContainText(b!.station_id);

  const all = page.getByRole('button', { name: 'Approve all' });
  await expect(all).toBeEnabled();
  await tabTo(page, all);
  await page.keyboard.press('Enter');
  await tabTo(page, dialog.getByRole('button', { name: 'Approve all' }));
  await page.keyboard.press('Enter');
  const decided = page.getByText(/^Plan for 03 Nov 2026 decided/);
  await expect(decided).toBeVisible();
  await page.reload();
  await expect(decided).toBeVisible();
  expect(
    await venzini.sql(
      `SELECT count(*)::int AS n FROM decision_log_entry WHERE delivery_day = '${DAY}' AND note = 'Typed with the keyboard'`,
    ),
  ).toEqual([{ n: 1 }]);
});
