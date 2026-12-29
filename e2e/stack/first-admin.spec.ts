// The first administrator, as the installation guide says it: an empty database in Docker (SEED_ON_START=false),
// the command, the login, then a second user made on the Users page. Its rules: apps/api/test/api/first-admin.e2e-spec.ts.
import { fillLogin, logout } from '../real/fixtures';
import { expect, test } from './browser';
import { composeEmpty, EMPTY } from './stack';

const PASSWORD = 'first-admin-password';
const COMMAND = ['node', 'dist/admin/first-admin.js'];
const NOUR = ['--name', 'Nour K.', '--login', 'nour.k'];

test.beforeAll(() => {
  test.setTimeout(200_000);
  composeEmpty(['down', '--volumes']);
  composeEmpty(['up', '-d', '--wait', '--wait-timeout', '180', 'web']);
});
test.afterAll(() => void composeEmpty(['down', '--volumes']));

/** Runs the command in the api container and gives all it wrote, the reason of a refusal included. */
function create(args: string[], input: string): string {
  try {
    return composeEmpty(['exec', '-T', 'api', ...COMMAND, ...args], input);
  } catch (error) {
    const { stdout, stderr } = error as { stdout: string; stderr: string };
    return stdout + stderr;
  }
}

test('an empty database: the first administrator, the login, a second user', async ({ page }) => {
  expect(create(NOUR, 'too-short')).toContain('must be at least 10 characters');
  expect(create(NOUR, `${PASSWORD}\n`)).toBe(
    'The administrator "nour.k" was created and can log in now.',
  );
  expect(create(['--name', 'Other', '--login', 'other.a'], PASSWORD)).toContain(
    'There is already an active administrator',
  );
  expect(composeEmpty(['logs', 'api', 'migrate'])).not.toContain(PASSWORD);

  await page.goto(`${EMPTY.address}/login`);
  await fillLogin(page, 'nour.k', PASSWORD);
  await page.getByRole('button', { name: 'New user' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Full name').fill('Test Manager');
  await dialog.getByLabel('Login').fill('test.manager');
  await dialog.getByLabel('Initial password').fill('second-user-password');
  await dialog.getByLabel('Role').selectOption({ label: 'Operations manager' });
  await dialog.getByRole('button', { name: 'Create user' }).click();
  await expect(page.getByRole('row', { name: /Test Manager/ })).toBeVisible();

  await logout(page);
  await fillLogin(page, 'test.manager', 'second-user-password');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
});
