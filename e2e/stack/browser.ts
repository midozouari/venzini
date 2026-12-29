import { test as base, expect, type Page } from '@playwright/test';
import { fillLogin, stubTiles } from '../real/fixtures';
import { PASSWORD } from './stack';

/** Everything the page policy refused in the pages of one test: it must stay empty. */
export const test = base.extend<{ refused: string[] }>({
  refused: [
    async ({ context }, use) => {
      const refused: string[] = [];
      await context.exposeBinding('policyRefused', (_, what: string) => void refused.push(what));
      await context.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', (e) =>
          (window as unknown as { policyRefused(what: string): void }).policyRefused(
            `${location.pathname}: ${e.effectiveDirective} ${e.blockedURI} ${e.sourceFile}:${e.lineNumber} ${e.sample}`,
          ),
        );
      });
      context.on('console', (m) => {
        if (/Content.Security.Policy/i.test(m.text())) refused.push(m.text());
      });
      await use(refused);
      expect(refused).toEqual([]);
    },
    { auto: true },
  ],
  page: async ({ page }, use) => {
    await stubTiles(page);
    await use(page);
  },
});

export { expect };

export async function login(page: Page, who: string, address = '/login') {
  await page.goto(address);
  await fillLogin(page, who, PASSWORD);
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
}
