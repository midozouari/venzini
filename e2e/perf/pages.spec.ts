// TC-PERF-01 (NFR-01), TC-PERF-02 (NFR-02, NFR-20) and TC-PERF-03 (NFR-19) through nginx, in Chrome. The numbers go to
// the folder PERF_RESULTS; docs/performance-report.md compares them with their targets.
import { writeFileSync } from 'node:fs';
import type { PlanView } from '@venzini/contracts';
import { test as base, type Page } from '@playwright/test';
import { answerTo, call, DAY, expect, stubTiles } from '../real/fixtures';
import { login } from '../stack/browser';

const test = base.extend({
  page: async ({ page }, use) => {
    await stubTiles(page);
    await use(page);
  },
});

/** Our limit is 120 requests a minute: the pages are opened at the pace of a person. */
const PACE_MS = 3_000;
const quantile = (all: number[], q: number) => {
  const sorted = [...all].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]!);
};
function report(
  name: string,
  target: string,
  ms: number[],
  limits: { p95?: number; max?: number },
) {
  const line = {
    name,
    target,
    runs: ms.length,
    median_ms: quantile(ms, 0.5),
    p95_ms: quantile(ms, 0.95),
    max_ms: quantile(ms, 1),
  };
  console.log(`PERF ${JSON.stringify(line)}`);
  if (process.env.PERF_RESULTS)
    writeFileSync(
      `${process.env.PERF_RESULTS}/${name.replace(/\W+/g, '-')}.json`,
      JSON.stringify({ ...line, each_ms: ms.map(Math.round) }, null, 2),
    );
  if (limits.p95) expect(line.p95_ms, `${name}, 95%`).toBeLessThanOrEqual(limits.p95);
  if (limits.max) expect(line.max_ms, `${name}, the slowest`).toBeLessThanOrEqual(limits.max);
}
const routes = (page: Page) => page.getByRole('region', { name: 'Routes' });

test('TC-PERF-03: 20 new plans, each within 10 s', async ({ page }) => {
  await login(page, 'sara.m');
  const ms: number[] = [];
  for (let i = 0; i < 20; i++) {
    const start = performance.now();
    const res = await call(page, 'POST', '/plans', { delivery_day: DAY });
    ms.push(performance.now() - start);
    expect(res.status()).toBe(201);
    await page.waitForTimeout(10_500); // at most 6 a minute
  }
  report('TC-PERF-03 new plan', 'each within 10 s', ms, { max: 10_000 });
});

test('TC-PERF-02: 50 loads of four pages, 95% within 3 s', async ({ page }) => {
  await login(page, 'sara.m');
  await call(page, 'POST', '/plans', { delivery_day: DAY });
  const pages: [string, string, (p: Page) => Promise<void>][] = [
    ['network', '/', (p) => expect(p.locator('.vz-marker').first()).toBeVisible()],
    [
      'forecast',
      '/forecast?station=ST005',
      (p) => expect(p.locator('main svg[role="img"]').first()).toBeVisible(),
    ],
    ['plan', '/planner', (p) => expect(routes(p).getByRole('listitem').first()).toBeVisible()],
    ['history', '/history', (p) => expect(p.getByRole('row').nth(1)).toBeVisible()],
  ];
  for (const [name, path, shown] of pages) {
    const ms: number[] = [];
    for (let i = 0; i < 50; i++) {
      await page.goto('about:blank');
      const start = performance.now();
      await page.goto(path);
      await shown(page);
      await expect(page.locator('.animate-pulse')).toHaveCount(0);
      ms.push(performance.now() - start);
      await page.waitForTimeout(Math.max(0, PACE_MS - ms.at(-1)!));
    }
    report(`TC-PERF-02 ${name}`, '95% within 3 s', ms, { p95: 3_000 });
  }
});

test('TC-PERF-01: 100 drags, from the drop to the new plan on the screen', async ({ page }) => {
  await login(page, 'sara.m');
  await call(page, 'POST', '/plans', { delivery_day: DAY });
  let view = await answerTo<PlanView>(page, '/plans?day=', () => page.goto('/planner'));
  await page.evaluate(() =>
    document.addEventListener(
      'pointerup',
      () => ((window as unknown as { dropped: number }).dropped = performance.now()),
      true,
    ),
  );
  const ms: number[] = [];
  for (let i = 0; i < 100; i++) {
    // The second stop of a route goes to the first place.
    const route = view.routes.find((r) => r.stops.length >= 2)!;
    const [first, second] = route.stops;
    const handle = (s: typeof first) =>
      page.getByRole('button', {
        name: `Drag ${s!.station_name} (${s!.station_id}) to reorder or move it`,
      });
    const card = routes(page)
      .getByRole('listitem', { name: new RegExp(`^${route.tanker_id}, `) })
      .getByRole('button')
      .first();
    await expect(card).toBeVisible();
    if ((await card.getAttribute('aria-expanded')) !== 'true') await card.click();
    await handle(second).scrollIntoViewIfNeeded();
    const from = (await handle(second).boundingBox())!;
    const to = (await handle(first).boundingBox())!;
    await page.evaluate(() => ((window as unknown as { dropped: number }).dropped = 0));
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, from.y - 10, { steps: 4 });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2 - 4, { steps: 4 });
    await page.waitForTimeout(250);
    const answered = page.waitForResponse((r) => r.url().includes('/edits'));
    // Seen by the page itself, on each frame: the dragged station is first in its card, nothing is calculated any more.
    const shown = page.evaluate(
      ([a, b]) =>
        new Promise<number>((done, fail) => {
          setTimeout(() => fail(new Error('the new order never appeared')), 20_000);
          const w = window as unknown as { dropped: number };
          const look = () => {
            const names = [...document.querySelectorAll('button[aria-label^="Drag "]')].map((e) =>
              e.getAttribute('aria-label')!,
            );
            const at = (id: string) => names.findIndex((n) => n.includes(`(${id})`));
            if (
              w.dropped &&
              at(b!) >= 0 &&
              at(b!) < at(a!) &&
              !document.body.textContent!.includes('Recalculating…')
            )
              done(performance.now() - w.dropped);
            else requestAnimationFrame(look);
          };
          look();
        }),
      [first!.station_id, second!.station_id],
    );
    await page.mouse.up();
    const res = await answered;
    expect(res.status()).toBe(200);
    view = (await res.json()) as PlanView;
    ms.push(await shown);
    await page.waitForTimeout(700);
  }
  report('TC-PERF-01 edit', '95% within 1 s, all within 2 s', ms, { p95: 1_000, max: 2_000 });
});
