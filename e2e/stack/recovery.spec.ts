// What happens to the pages when a container stops, and to the data when the whole stack is made again.
import { menu } from '../real/fixtures';
import { expect, login, test } from './browser';
import { compose, docker, PROJECT, start } from './stack';

const UNREACHABLE = 'Venzini could not be reached. Please try again.';

// First here, before the API is stopped: it has been running since the start of the tests.
test('the daily purge has run a minute after the start (SDD 5.5.5)', async () => {
  test.setTimeout(100_000);
  const line = () =>
    compose(['logs', '--no-log-prefix', 'api'])
      .split('\n')
      .find((l) => l.includes('"context":"Purge"')) ?? '';
  await expect.poll(line, { timeout: 80_000 }).not.toBe('');
  // The four sessions of the sample data ended weeks ago; its plans were decided and its forecasts are new.
  expect(JSON.parse(line())).toMatchObject({
    level: 'info',
    msg: 'daily purge done',
    plans: 0,
    forecasts: 0,
    sessions: 4,
  });
});

test('the API stops: Docker starts it again, and the open page goes on', async ({ page }) => {
  await login(page, 'karim.b');
  const restarts = () =>
    Number(docker(['inspect', '--format', '{{.RestartCount}}', `${PROJECT}-api-1`]));
  const before = restarts();
  compose(['exec', '-T', 'api', 'kill', '1']);
  await page.getByRole('button', { name: 'Next day' }).click();
  await expect(page.getByText(UNREACHABLE).first()).toBeVisible();
  // The sample data has no resources for that day.
  const nextDay = page.getByRole('heading', { name: 'No resources uploaded for this day' });
  await expect(async () => {
    await page.getByRole('button', { name: 'Try again' }).click({ timeout: 1_000 });
    await expect(nextDay).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 40_000 });
  expect(restarts()).toBe(before + 1);
});

test('the whole stack is removed and started again: the data and the session are kept', async ({
  page,
}) => {
  test.setTimeout(200_000);
  await login(page, 'sara.m');
  await menu(page, 'Decision history').click();
  const newest = page.getByRole('region', { name: 'Decisions' }).getByRole('row').nth(1);
  await expect(newest).toContainText('Approved');
  const text = await newest.innerText();
  // Without --volumes: the containers go, the data stays.
  compose(['down']);
  await page.getByRole('searchbox').fill('ST');
  await expect(page.getByText(UNREACHABLE).first()).toBeVisible();
  start();
  await page.reload();
  await expect(newest).toHaveText(text, { useInnerText: true });
});
