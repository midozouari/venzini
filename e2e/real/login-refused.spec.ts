// Refused logins on the real API (BR-14, NFR-23): a lock after 5 wrong passwords, and too many tries. Its own
// API, because the limit counts every login of the minute.
import { expect, fillLogin, login, PASSWORD, test } from './fixtures';

test.use({ file: 'login-refused' });

test('5 wrong passwords lock the account; too many tries say to wait', async ({ page }) => {
  await login(page, 'karim.b', 'a-wrong-password');
  const error = page.getByRole('alert');
  await expect(error).toHaveText('Login or password is incorrect.');
  await expect(page.getByLabel('Login')).toHaveValue('karim.b');
  for (let i = 0; i < 4; i++) {
    const refused = page.waitForResponse('**/auth/login');
    await fillLogin(page, 'karim.b', 'a-wrong-password');
    await refused;
  }
  await fillLogin(page, 'karim.b');
  await expect(error).toHaveText('Too many attempts. Try again in 15 minutes.');

  for (let i = 0; i < 5; i++) {
    const answered = page.waitForResponse('**/auth/login');
    await fillLogin(page, 'karim.b');
    await answered;
  }
  await expect(error).toHaveText('Too many requests. Please wait a moment.');
  await expect(page.getByLabel('Login')).toHaveValue('karim.b');
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue(PASSWORD);
});
