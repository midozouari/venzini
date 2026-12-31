// Steps that the suites have in common: the demo (tests), the real API (real) and Docker (stack).
import { type Locator, type Page } from '@playwright/test';

/** On the login page already shown. */
export async function typeLogin(page: Page, who: string, password: string) {
  await page.getByLabel('Login').fill(who);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
}

/** Saves the resources typed on the page, and says yes to the question. */
export async function saveResources(page: Page) {
  await page.getByRole('button', { name: 'Save resources' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save resources' }).click();
}

/** From the delivery day of the sample data to 01 Nov 2026, a day already decided. */
export async function twoDaysBack(page: Page) {
  await page.getByRole('button', { name: 'Previous day' }).click();
  await page.getByRole('button', { name: 'Previous day' }).click();
}

export const resourcesTab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Resources views' }).getByRole('link', { name });

/** A station with one tank of Diesel, typed in the dialog "New station". */
export async function fillStation(dialog: Locator, id: string, safety: string, level: string) {
  await dialog.getByLabel('Station ID').fill(id);
  await dialog.getByLabel('Name').fill('Test Corner');
  await dialog.getByLabel('Region').selectOption({ index: 1 });
  await dialog.getByLabel('Latitude').fill('36.8');
  await dialog.getByLabel('Longitude').fill('10.1');
  await dialog.getByLabel('Fuel type').selectOption({ label: 'Diesel' });
  await dialog.getByLabel('Capacity (L)').fill('20000');
  await dialog.getByLabel('Safety stock (L)').fill(safety);
  await dialog.getByLabel('Current level (L)').fill(level);
}
