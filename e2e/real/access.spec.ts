// UC-01 and AC-01 on the real API: every page for every role, by the menu and by typing the address, and what
// the API answers behind a page that is refused. Who may open what is written here from SDD 5.12.3 and 6.1.1.
import { call, DAY, enter, expect, fillLogin, login, menu, test } from './fixtures';

const SARA = 'sara.m';
const KARIM = 'karim.b';
const NADIA = 'nadia.a';
type Who = typeof SARA | typeof KARIM | typeof NADIA;

/** The address, its title, who may open it, and what the page asks the API for. */
const PAGES: [path: string, title: string, who: Who[], data: string][] = [
  ['/network', 'Network overview', [SARA], `/network?day=${DAY}`],
  ['/forecast', 'Station forecast', [SARA], '/forecasts?station=ST001&fuel=P95'],
  ['/forecast/totals', 'Forecast totals', [SARA], '/forecasts/totals?level=network&fuel=P95'],
  ['/resources', 'Resources', [SARA, KARIM], `/resources/${DAY}`],
  ['/resources/trips', 'Trips', [SARA, KARIM], `/trips?day=${DAY}`],
  // A manager may read these totals, on the page of the forecasts.
  ['/resources/warehouse-forecast', 'Warehouse forecast', [KARIM], ''],
  ['/planner', 'Delivery planner', [SARA], `/plans?day=${DAY}`],
  ['/approvals', 'Review and approve', [SARA], `/plans?day=${DAY}`],
  ['/history', 'Decision history', [SARA, KARIM, NADIA], '/decisions'],
  ['/admin/users', 'Administration', [NADIA], '/users'],
  ['/admin/stations', 'Administration', [SARA, NADIA], '/stations'],
];
const MENU: Record<Who, [name: string, path: string][]> = {
  'sara.m': [
    ['Network', '/network'],
    ['Forecasts', '/forecast'],
    ['Resources', '/resources'],
    ['Delivery plan', '/planner'],
    ['Approvals', '/approvals'],
    ['Stations', '/admin/stations'],
    ['Decision history', '/history'],
  ],
  'karim.b': [
    ['Resources', '/resources'],
    ['Trips', '/resources/trips'],
    ['Warehouse forecast', '/resources/warehouse-forecast'],
    ['Decision history', '/history'],
  ],
  'nadia.a': [
    ['Users', '/admin/users'],
    ['Stations', '/admin/stations'],
    ['Decision history', '/history'],
  ],
};
const REFUSED = "You don't have access to this page.";

for (const [who, entries] of Object.entries(MENU) as [Who, [string, string][]][]) {
  test(`${who}: the first page and every page of the menu`, async ({ page }) => {
    await enter(page, who);
    await expect(page).toHaveURL(new RegExp(`${entries[0]![1]}$`));
    const links = page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link')
      .filter({ hasText: /./ });
    await expect(links).toHaveText(entries.map(([name]) => name));
    for (const [name, path] of entries) {
      await menu(page, name).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      const title = PAGES.find(([p]) => p === path)![1];
      await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
      await expect(page.getByText(REFUSED)).toHaveCount(0);
    }
  });

  test(`${who}: every address typed, and the API behind it`, async ({ page }) => {
    await enter(page, who);
    for (const [path, title, allowed, data] of PAGES) {
      await page.goto(path);
      const refused = page.getByText(REFUSED);
      if (allowed.includes(who)) {
        await expect(
          page.getByRole('heading', { level: 1, name: title, exact: true }),
          path,
        ).toBeVisible();
        await expect(page.locator('.animate-pulse'), path).toHaveCount(0);
        await expect(refused, path).toHaveCount(0);
      } else {
        await expect(refused, path).toBeVisible();
        // By the page itself, before it asks the API, which refuses with the same sentence.
        await expect(page.getByText('Your role does not include this screen.'), path).toBeVisible();
        if (data) expect((await call(page, 'GET', data)).status(), path).toBe(403);
      }
    }
    await page.goto('/no-such-page');
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    await expect(page.getByRole('main')).toContainText(/find|exist/);
  });
}

test('without a login: every address leads to the login page, the API answers 401, and the login leads back', async ({
  page,
}) => {
  for (const [path, , , data] of PAGES) {
    await page.goto(path);
    await expect(page.getByLabel('Login'), path).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
    if (data) expect((await call(page, 'GET', data)).status(), path).toBe(401);
  }
  // The last address was the one of the stations: that is where the login leads.
  await fillLogin(page, SARA);
  await expect(page).toHaveURL(/\/admin\/stations$/);
  await expect(page.getByRole('region', { name: 'Stations' })).toBeVisible();
});

test('a deactivated account is refused, and an unknown one is not told apart from a wrong password', async ({
  page,
  venzini,
}) => {
  const [last] = await venzini.sql(`SELECT coalesce(max(id), 0)::int AS id FROM login_attempt`);
  await login(page, 'omar.b');
  await expect(page.getByRole('alert')).toContainText('deactivated');
  // Told only to who knows the password: with a wrong one, the state of the account stays hidden.
  await fillLogin(page, 'omar.b', 'a-wrong-password');
  await expect(page.getByRole('alert')).toHaveText('Login or password is incorrect.');
  await fillLogin(page, 'nobody.x');
  await expect(page.getByRole('alert')).toHaveText('Login or password is incorrect.');
  await expect(page).toHaveURL(/\/login$/);
  // "success" is the password check alone.
  expect(
    await venzini.sql(
      `SELECT login, success FROM login_attempt WHERE id > ${last!.id} ORDER BY id`,
    ),
  ).toEqual([
    { login: 'omar.b', success: true },
    { login: 'omar.b', success: false },
    { login: 'nobody.x', success: false },
  ]);
});
