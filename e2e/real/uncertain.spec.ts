// AC-05 on the real API: "Uncertain forecast" stands on the forecast, the plan and the approvals for exactly
// the forecasts below 70%, with missing data (SC-06) and at the limits of the risk levels (SC-07, AC-06).
import type { Forecast, Network } from '@venzini/contracts';
import type { Page } from '@playwright/test';
import { answerTo, enter, expect, madePlan, test } from './fixtures';
import { hours, RISK } from './words';

const FLAG = 'Uncertain forecast';

async function flagOnThreePages(page: Page) {
  await enter(page, 'sara.m');
  const view = await madePlan(page);
  const stops = view.routes.flatMap((r) => r.stops);
  const [unsure, sure] = [stops.filter((s) => s.uncertain), stops.filter((s) => !s.uncertain)];
  expect(unsure.length).toBeGreaterThan(0);
  expect(sure.length).toBeGreaterThan(0);

  await page.goto('/approvals');
  for (const s of stops)
    await expect(
      page.getByRole('listitem', { name: `${s.station_name} (${s.station_id})` }).getByText(FLAG),
      s.station_id,
    ).toHaveCount(s.uncertain ? 1 : 0);

  for (const s of [unsure[0]!, sure[0]!]) {
    await page.goto(`/planner?station=${s.station_id}`);
    const routes = page.getByRole('region', { name: 'Routes' });
    await expect(routes.getByText(`Priority ${s.priority_rank}`, { exact: true })).toBeVisible();
    await expect(routes.getByText(FLAG)).toHaveCount(s.uncertain ? 1 : 0);

    // A stop is uncertain when the forecast of one of its fuels is.
    const answers: Forecast[] = [];
    for (const q of s.quantities) {
      const f = await answerTo<Forecast>(page, '/forecasts?', () =>
        page.goto(`/forecast?station=${s.station_id}&fuel=${q.fuel_type_id}`),
      );
      answers.push(f);
      expect(f.uncertain).toBe(f.overall_confidence < 70);
      await expect(page.getByText(`${f.overall_confidence}%`).first()).toBeVisible();
      await expect(page.getByText(FLAG).first()).toBeVisible({ visible: f.uncertain });
      if (f.uncertain)
        await expect(page.getByText((f.baseline_note ?? f.uncertain_reason)!)).toBeVisible();
    }
    expect(answers.some((f) => f.uncertain)).toBe(s.uncertain);
  }
  return view;
}

test.describe('SC-06, missing data', () => {
  test.use({ scenario: 'SC-06' });

  test('the flag on the forecast, the plan and the approvals', async ({ page }) => {
    const view = await flagOnThreePages(page);
    // ST016 has no road distance: it is not served, and the page says why.
    const [left] = view.unserved;
    expect(left!.station_id).toBe('ST016');
    await page.goto('/planner');
    await expect(page.getByRole('region', { name: 'Not served today' })).toContainText(
      "ST016 is not served today: no road distance is known for this station. It moves up in tomorrow's plan.",
    );
  });

  test('a station without sales uses similar stations and says so', async ({ page, venzini }) => {
    expect(
      await venzini.sql(
        `SELECT count(*)::int AS n FROM sales_history WHERE station_id = 'ST019' AND fuel_type_id = 'DIESEL'`,
      ),
    ).toEqual([{ n: 0 }]);
    await enter(page, 'sara.m');
    const f = await answerTo<Forecast>(page, '/forecasts?', () =>
      page.goto('/forecast?station=ST019&fuel=DIESEL'),
    );
    expect(f.baseline).toBe('similar_stations');
    expect(f.overall_confidence).toBeLessThanOrEqual(60);
    await expect(page.getByText('Similar-stations baseline')).toBeVisible();
    await expect(page.getByText(f.baseline_note!)).toBeVisible();
  });
});

test.describe('SC-07, the limits of the risk levels', () => {
  test.use({ scenario: 'SC-07' });

  test('the flag on the forecast, the plan and the approvals', async ({ page }) => {
    await flagOnThreePages(page);
  });

  test('23 h is high, 24 h and 72 h are medium, 73 h is low', async ({ page }) => {
    await enter(page, 'sara.m');
    const network = await answerTo<Network>(page, '/network?', () => page.reload());
    const groups = page.getByRole('button', { name: /^(Medium|Low) risk · \d/ });
    await expect(groups).toHaveCount(2);
    for (const group of await groups.all()) await group.click();
    for (const [station, fuel, h, level] of [
      ['ST001', 'Petrol 95', 23, 'high'],
      ['ST005', 'Diesel', 24, 'medium'],
      ['ST009', 'Petrol 95', 72, 'medium'],
      ['ST012', 'Diesel', 73, 'low'],
    ] as const) {
      const { name, tanks } = network.stations.find((s) => s.station_id === station)!;
      const tank = tanks.find((t) => t.fuel_type_id === (fuel === 'Diesel' ? 'DIESEL' : 'P95'))!;
      expect(hours(tank.hours_to_stockout)).toBe(`${h} h`);
      await page
        .getByRole('button', { name: new RegExp(`${name} · ${station}`) })
        .first()
        .click();
      const row = page
        .getByRole('region', { name })
        .getByRole('listitem')
        .filter({ has: page.getByRole('heading', { name: fuel }) });
      await expect(row, station).toContainText(`${RISK[level]} · ${h} h`);
      await page.keyboard.press('Escape');
      if (level !== 'high')
        for (const group of await groups.all())
          if ((await group.getAttribute('aria-expanded')) === 'false') await group.click();
    }
    // Only the high ones raise an alert.
    const alerts = page.getByRole('list', { name: 'Stockout alerts' });
    await expect(alerts).toContainText('ST001');
    await expect(alerts).not.toContainText(/ST009|ST012/);
  });
});
