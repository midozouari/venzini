// AC-09 on the real API: too few tankers (SC-02) gives a partial plan that names who is left out and why; a
// missing resource (SC-03) gives no plan, and says which one.
import type { PlanView } from '@venzini/contracts';
import { answerTo, call, DAY, enter, expect, menu, planNow, someoneElse, test } from './fixtures';

const plans = `SELECT count(*)::int AS n FROM plan WHERE delivery_day = '${DAY}'`;

test.describe('SC-02, too few tankers', () => {
  test.use({ scenario: 'SC-02' });

  test('the least urgent station is left out, in full words, on the plan and the approvals', async ({
    page,
    venzini,
  }) => {
    await enter(page, 'sara.m');
    await menu(page, 'Delivery plan').click();
    const view = await answerTo<PlanView>(page, '/plans', () =>
      page.getByRole('button', { name: 'Generate plan' }).click(),
    );
    const served = view.routes.flatMap((r) => r.stops);
    const left = [...new Set(view.unserved.map((u) => u.station_id))];
    expect(left).toEqual(['ST011']);
    // Nobody at high risk waits while a less urgent station of the same warehouse is served.
    expect(served.filter((s) => s.risk_level === 'high').map((s) => s.station_id)).toEqual(
      expect.arrayContaining(['ST005', 'ST014', 'ST019']),
    );
    const sentence = `ST011 is not served today: ${view.unserved[0]!.reason}. It moves up in tomorrow's plan.`;
    const list = page.getByRole('region', { name: 'Not served today' });
    await expect(list).toContainText('Not served today (1)');
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(list).toContainText(sentence);
    await expect(list).toContainText('Medium');
    await page.reload();
    await expect(list).toContainText(sentence);
    await menu(page, 'Approvals').click();
    await expect(list).toContainText(sentence);
    await expect(page.getByRole('listitem', { name: /\(ST011\)$/ })).toHaveCount(0);

    const [stored] = await venzini.sql(
      `SELECT unserved FROM plan WHERE plan_id = '${view.plan.plan_id}'`,
    );
    expect((stored!.unserved as { station_id: string }[]).map((u) => u.station_id)).toEqual([
      'ST011',
      'ST011',
    ]);
  });
});

test.describe('SC-03, no driver', () => {
  test.use({ scenario: 'SC-03' });

  test('no plan and the reason; with a driver again, a plan', async ({
    page,
    browser,
    venzini,
  }) => {
    await enter(page, 'sara.m');
    await menu(page, 'Delivery plan').click();
    const make = page.getByRole('button', { name: 'Generate plan' });
    await make.click();
    await expect(page.getByRole('alert')).toHaveText(
      'No plan can be made: no drivers for 03 Nov 2026.',
    );
    expect(await venzini.sql(plans)).toEqual([{ n: 0 }]);
    await menu(page, 'Approvals').click();
    await expect(page.getByText('No plan to review for 03 Nov 2026')).toBeVisible();

    const karim = await someoneElse(browser, venzini, 'karim.b');
    const drivers = karim.getByRole('region', { name: 'Drivers' });
    await expect(drivers).toContainText('0 of 6 available');
    await drivers.getByRole('switch').first().click();
    await karim.getByRole('button', { name: 'Save resources' }).click();
    await karim.getByRole('dialog').getByRole('button', { name: 'Save resources' }).click();
    await expect(karim.getByText(/^Saved as version/)).toBeVisible();
    await karim.reload();
    await expect(drivers).toContainText('1 of 6 available');
    await karim.context().close();

    await menu(page, 'Delivery plan').click();
    await make.click();
    await expect(page.getByRole('region', { name: 'Routes' })).toBeVisible();
    await page.reload();
    const view = await planNow(page);
    // One driver: one tanker, for one or two trips.
    expect(new Set(view.routes.map((r) => r.tanker_id)).size).toBe(1);
    await expect(page.getByRole('region', { name: 'Routes' })).toContainText(
      `${view.routes.length} routes`,
    );
    expect((await call(page, 'GET', `/plans/${view.plan.plan_id}`)).status()).toBe(200);
  });
});
