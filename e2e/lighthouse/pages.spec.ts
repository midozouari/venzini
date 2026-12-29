// Lighthouse CI on the login, network, planner and history pages (plan of Phase 8, 6.4): accessibility must
// reach 95; the other scores are only shown, since they change with the machine. The pages are those of the
// test's own Venzini, read as a logged-in manager. Nothing is sent anywhere: the reports stay in
// test-results/lighthouse.
import { execFile } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from '@playwright/test';
import { DAY, enter, expect, madePlan, test } from '../real/fixtures';

const OUT = fileURLToPath(new URL('../test-results/lighthouse/', import.meta.url));
const CLI = createRequire(import.meta.url).resolve('@lhci/cli/src/cli.js');

/** Beside this process, which goes on serving the pages. */
const lhci = (...args: string[]) =>
  promisify(execFile)(process.execPath, [CLI, ...args], {
    cwd: OUT,
    env: { ...process.env, CHROME_PATH: chromium.executablePath() },
    timeout: 120_000,
  });

interface Report {
  requestedUrl: string;
  finalDisplayedUrl: string;
  runtimeError?: { message: string };
  categories: Record<string, { title: string; score: number | null }>;
}

test('accessibility is at least 95 on the four pages', async ({ page, context, venzini }) => {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const settings = (extraHeaders?: object) => ({
    ci: {
      collect: {
        numberOfRuns: 1,
        settings: {
          preset: 'desktop',
          onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
          // GitHub's Linux doesn't let this Chrome make its sandbox; it opens our own pages only.
          chromeFlags: `--headless=new${process.env.CI ? ' --no-sandbox' : ''}`,
          ...(extraHeaders ? { extraHeaders: JSON.stringify(extraHeaders) } : {}),
        },
      },
      assert: { assertions: { 'categories:accessibility': ['error', { minScore: 0.95 }] } },
    },
  });
  const collect = async (name: string, config: object, paths: string[], ...more: string[]) => {
    writeFileSync(`${OUT}${name}.json`, JSON.stringify(config));
    await lhci(
      'collect',
      `--config=${name}.json`,
      ...paths.map((p) => `--url=${venzini.url}${p}`),
      ...more,
    );
  };

  await collect('visitor', settings(), ['/login']);
  await enter(page, 'sara.m');
  await madePlan(page);
  const cookie = (await context.cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
  await collect(
    'manager',
    settings({ Cookie: cookie }),
    ['/network', `/planner?day=${DAY}`, '/history'],
    '--additive',
  );
  // The session ends with this test; its cookie doesn't stay in a file either.
  rmSync(`${OUT}manager.json`);

  // One report per page, without the session cookie that Lighthouse writes in it.
  const raw = `${OUT}.lighthouseci/`;
  const secrets = (await context.cookies()).map((c) => c.value);
  const reports: Report[] = [];
  for (const file of readdirSync(raw).filter((f) => /^lhr-.*\.json$/.test(f))) {
    const report = JSON.parse(readFileSync(raw + file, 'utf8')) as Report;
    reports.push(report);
    const { pathname } = new URL(report.requestedUrl);
    const html = readFileSync(raw + file.replace(/json$/, 'html'), 'utf8');
    writeFileSync(
      `${OUT}${pathname.slice(1)}.html`,
      secrets.reduce((text, secret) => text.replaceAll(secret, 'hidden'), html),
    );
    console.log(
      pathname.padEnd(9),
      Object.values(report.categories)
        .map((c) => `${c.title} ${Math.round((c.score ?? 0) * 100)}`)
        .join(' · '),
    );
  }
  await lhci('assert', '--config=visitor.json').finally(() => rmSync(raw, { recursive: true }));
  expect(reports).toHaveLength(4);
  for (const r of reports) {
    expect(r.runtimeError).toBeUndefined();
    // The page asked for, and not the login page in its place.
    expect(new URL(r.finalDisplayedUrl).pathname).toBe(new URL(r.requestedUrl).pathname);
  }
});
