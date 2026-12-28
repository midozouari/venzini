// Two managers on one plan: the second one is told that it changed, sees the new one, and keeps what they
// typed (ERR-API-03).
import type { PlanView } from '@venzini/contracts';
import { answerTo, enter, expect, menu, test } from './fixtures';

test.use({ file: 'two-managers' });
const CHANGED = 'This plan changed since you opened it. The latest version is now shown.';

test('the second manager sees the new plan, and what they typed is kept', async ({
  page: sara,
  browser,
  venzini,
}) => {
  test.setTimeout(120_000);
  await enter(sara, 'sara.m');
  await menu(sara, 'Delivery plan').click();
  const view = await answerTo<PlanView>(sara, '/plans', () =>
    sara.getByRole('button', { name: 'Generate plan' }).click(),
  );
  const youssef = await (await browser.newContext({ baseURL: venzini.url })).newPage();
  await enter(youssef, 'youssef.t');
  await youssef.goto('/approvals');
  const stops = view.routes.flatMap((r) => r.stops);
  const [a, b] = [stops[0]!, stops[1]!];

  // Youssef writes a note while Sara approves another delivery.
  await youssef.getByRole('button', { name: `Reject ${b.station_id}`, exact: true }).click();
  const dialog = youssef.getByRole('dialog');
  await dialog.getByLabel('Note (optional)').fill('Written before the change');
  const route = view.routes.find((r) => r.stops.length >= 2)!;
  const moved = route.stops[1]!;
  await sara.goto(`/planner?station=${moved.station_id}`);
  await answerTo(sara, '/edits', () =>
    sara
      .getByRole('button', { name: `Move ${moved.station_name} (${moved.station_id}) up` })
      .click(),
  );
  await dialog.getByRole('button', { name: `Reject ${b.station_id}` }).click();
  await expect(dialog.getByRole('alert')).toHaveText(CHANGED);
  await expect(dialog.getByLabel('Note (optional)')).toHaveValue('Written before the change');
  await expect(dialog).toContainText(
    'The route changes of this plan (reorders and moves) are replaced.',
  );
  await dialog.getByRole('button', { name: 'Back' }).click();
  await expect(youssef.getByText(/version 2/)).toBeVisible();

  // Now Sara is late, on the planner: her quantity stays in the dialog.
  await youssef.getByRole('button', { name: `Approve ${a.station_id}`, exact: true }).click();
  await expect(youssef.getByText(`${a.station_id} approved.`)).toBeVisible();
  const q = moved.quantities.find((x) => x.final_l > 1000)!;
  await sara
    .getByRole('button', { name: /^Edit quantity/ })
    .first()
    .click();
  const litres = sara.getByRole('dialog').getByLabel('Litres');
  await litres.fill(String(q.final_l - 1000));
  await sara.getByRole('checkbox').check();
  await sara.getByRole('button', { name: 'Save quantity' }).click();
  await expect(sara.getByRole('dialog').getByRole('alert')).toHaveText(CHANGED);
  await expect(litres).toHaveValue(String(q.final_l - 1000));
  await sara.getByRole('dialog').getByRole('button', { name: 'Back' }).click();
  await menu(sara, 'Approvals').click();
  await expect(
    sara.getByRole('listitem').filter({ hasText: a.station_id }).getByText('Approved'),
  ).toBeVisible();
  await youssef.context().close();
});

test('both approve the same delivery at once: one decision, and the other one is told', async ({
  page: sara,
  browser,
  venzini,
}) => {
  await enter(sara, 'sara.m');
  const youssef = await (await browser.newContext({ baseURL: venzini.url })).newPage();
  await enter(youssef, 'youssef.t');
  await sara.goto('/approvals');
  await youssef.goto('/approvals');
  const station = (await sara
    .getByRole('button', { name: /^Reject ST/ })
    .first()
    .textContent())!.match(/ST\d+/)![0];
  // The same decision by both: one is recorded, the other one is told.
  await Promise.all(
    [sara, youssef].map(async (p) => {
      await p.getByRole('button', { name: `Approve ${station}`, exact: true }).click();
    }),
  );
  await expect
    .poll(
      async () =>
        (await sara.getByText(CHANGED).count()) + (await youssef.getByText(CHANGED).count()),
    )
    .toBe(1);
  expect(
    await venzini.sql(
      `SELECT count(*)::int AS n FROM decision_log_entry WHERE station_id = '${station}' AND delivery_day = '2026-11-03'`,
    ),
  ).toEqual([{ n: 1 }]);
  await youssef.context().close();

  // Approve all, with a double click: the plan is decided once.
  await sara.getByRole('button', { name: 'Approve all' }).click();
  await sara.getByRole('dialog').getByRole('button', { name: 'Approve all' }).dblclick();
  await expect(
    sara.getByText(/^Plan for 03 Nov 2026 decided: \d+ actions approved\./),
  ).toBeVisible();
  expect(
    await venzini.sql(
      `SELECT count(*)::int AS n FROM decision_log_entry WHERE scope = 'plan' AND delivery_day = '2026-11-03'`,
    ),
  ).toEqual([{ n: 1 }]);
});
