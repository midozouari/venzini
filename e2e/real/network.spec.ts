// UI-02 Network and UI-03 Forecasts on the real API (UC-03, UC-04): the pages say what the API answers, and
// nothing false with the real date.
import type { Forecast, ForecastTotals, Network } from '@venzini/contracts';
import { answerTo, enter, expect, login, menu, still, test } from './fixtures';

const litres = (n: number) => `${n.toLocaleString('en-US')} L`;

test('the network page shows the answer of the API', async ({ page }) => {
  const network = await answerTo<Network>(page, '/network?', () => login(page, 'sara.m'));
  const alerts = page.getByRole('list', { name: 'Stockout alerts' }).getByRole('listitem');
  await expect(alerts).toHaveCount(network.alerts.length);
  for (const [i, a] of network.alerts.entries()) {
    const shown =
      a.hours_to_stockout < 1 ? 'Less than 1 h' : `${Math.floor(a.hours_to_stockout)} h`;
    // Alone: the reason says "14 hours" too, which also begins with "14 h".
    await expect(alerts.nth(i).getByText(shown, { exact: true })).toBeVisible();
    await expect(alerts.nth(i)).toContainText(a.reason);
  }
  await expect(page.getByText(/Levels as of/)).toContainText('02 Nov 2026');
  await page.getByRole('button', { name: 'Show stock' }).click();
  await expect(page.getByRole('dialog').getByRole('row')).toHaveCount(
    network.warehouses.length + 1,
  );
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Zoom out' }).click();

  await page.getByRole('button', { name: /^Data unavailable/ }).click();
  await page.getByRole('button', { name: /ST017/ }).click();
  await expect(page.getByText(/^Data unavailable for ST017: no /)).toBeVisible();
  await page.keyboard.press('Escape');
  await alerts.first().getByRole('button').click();
  await page.getByRole('link', { name: 'Open forecast' }).click();
  await expect(page).toHaveURL(/\/forecast\?station=/);
});

test('one of two tanks without a level: the known risk stays, and the page says what is missing', async ({
  page,
  venzini,
}) => {
  const network = await answerTo<Network>(page, '/network?', () => login(page, 'sara.m'));
  const { station_id, tanks } = network.stations.find(
    (s) => s.risk_level === 'low' && s.tanks.length === 2,
  )!;
  await venzini.sql(
    `UPDATE tank SET current_level_l = NULL, level_updated_at = NULL
     WHERE station_id = '${station_id}' AND fuel_type_id = '${tanks[1]!.fuel_type_id}'`,
  );
  await page.reload();
  const fuel = tanks[1]!.fuel_type_id === 'DIESEL' ? 'Diesel' : 'Petrol 95';
  await page
    .getByRole('button', { name: /^(Low|Medium) risk/ })
    .first()
    .click();
  await page.getByRole('button', { name: /^Low risk/ }).click();
  await expect(
    page.getByText(new RegExp(`Data unavailable for ${station_id}: .*${fuel}`)),
  ).toBeVisible();
});

test('the forecast pages show the answers of the API', async ({ page }) => {
  await login(page, 'sara.m');
  const f = await answerTo<Forecast>(page, '/forecasts?', () => menu(page, 'Forecasts').click());
  const main = page.getByRole('main');
  await expect(main).toContainText(litres(f.daily[0]!.litres));
  await expect(main).toContainText('First forecast day, Tue 03 Nov 2026');
  await expect(main).not.toContainText('Tomorrow');
  for (const x of f.factors.slice(0, 3)) await expect(main).toContainText(x.explanation);
  await page.getByRole('button', { name: /Show as table/ }).click();
  await expect(page.getByRole('table').getByRole('row')).toHaveCount(
    f.recent_actuals.length + f.daily.length + 1,
  );
  await page.getByRole('button', { name: /Show all factors/ }).click();
  const diesel = await answerTo<Forecast>(page, 'fuel=DIESEL', () =>
    page.getByRole('radio', { name: 'Diesel' }).click(),
  ).catch(() => null);
  if (diesel) await expect(main).toContainText(litres(diesel.daily[0]!.litres));

  const totals = await answerTo<ForecastTotals>(page, '/forecasts/totals?', () =>
    page.getByRole('link', { name: 'Totals' }).click(),
  );
  await expect(main).toContainText(litres(totals.groups[0]!.days[0]!.total_l));
  await expect(main).not.toContainText('Tomorrow');
  await page.getByRole('radio', { name: 'By warehouse' }).click();
  await expect(page.getByRole('region', { name: /forecast total/ })).not.toHaveCount(1);
});

test('a button with the pointer on its lowest pixel stands still', async ({ page }) => {
  await enter(page, 'sara.m');
  const button = page.getByRole('link', { name: 'Plan deliveries' });
  await expect(button).toBeVisible();
  await still(page);
  await page.mouse.move(5, 5);
  const box = (await button.boundingBox())!;
  // The last whole pixel of the button: a mouse stops on whole pixels only.
  await page.mouse.move(Math.round(box.x + box.width / 2), Math.ceil(box.y + box.height) - 1);
  // Of 60 images of the screen, the lift takes the first ones; the last 30 are all the same.
  const tops = await button.evaluate(async (el) => {
    const seen: number[] = [];
    for (let i = 0; i < 60; i++) {
      await new Promise(requestAnimationFrame);
      seen.push(el.getBoundingClientRect().top);
    }
    return seen;
  });
  expect(new Set(tops.slice(-30)).size).toBe(1);
});
