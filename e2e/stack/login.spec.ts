// The session cookie is always Secure. A browser takes such a cookie from http://localhost all the same,
// because this address never leaves the computer; from any other http:// address it refuses it.
import { expect, login, test } from './browser';
import { PAGES, SECURE_PAGES } from './stack';

for (const address of [PAGES, SECURE_PAGES])
  test(`login, reload and logout on ${address}`, async ({ page, context }) => {
    await login(page, 'karim.b', `${address}/login`);
    expect(
      (await context.cookies()).map((c) => [c.name, c.secure, c.httpOnly, c.sameSite]),
    ).toEqual([['vz_session', true, true, 'Strict']]);
    await page.reload();
    await expect(page.getByRole('region', { name: 'Tankers' })).toBeVisible();
    await page.getByRole('button', { name: 'Log out' }).click();
    await expect(page.getByLabel('Login')).toBeVisible();
    // HTTPS on 8443 asks the browser for HTTPS (HSTS), but must never close the plain address of this computer.
    await page.goto(`${PAGES}/login`);
    expect(page.url()).toBe(`${PAGES}/login`);
    await expect(page.getByLabel('Login')).toBeVisible();
  });
