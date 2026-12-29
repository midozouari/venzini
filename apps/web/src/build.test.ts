// @vitest-environment node
// P8-T2: nothing of the mock is in the real build. Both builds are made in a temporary folder and their files
// are searched; the same words must be found in the demo, so the search itself is proven to work.
import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const web = fileURLToPath(new URL('..', import.meta.url));
const out = mkdtempSync(join(tmpdir(), 'venzini-build-'));

/** Words of the mock, of the sample data and of the developer toolbar. */
const WORDS = [
  'setupWorker',
  'Westside Terminal',
  'Harbor Road',
  'fc-sim',
  'venzini-demo',
  'karim.b',
  'SC-03',
  'PL-2211',
  'MVP prototype',
  'Reset demo data',
  'earlier session of the demo',
];

async function build(mode: 'production' | 'demo') {
  const outDir = join(out, mode);
  // Vitest's own NODE_ENV=test would give a development build.
  const env = { ...process.env, NODE_ENV: 'production' };
  await promisify(execFile)(
    process.execPath,
    ['node_modules/vite/bin/vite.js', 'build', '--mode', mode, '--outDir', outDir, '--emptyOutDir'],
    { cwd: web, env },
  );
  const files = readdirSync(outDir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name));
  const texts = files.map((f) => readFileSync(f, 'utf8'));
  return {
    names: files.map((f) => relative(outDir, f).replaceAll('\\', '/')),
    found: WORDS.filter((w) => texts.some((t) => t.includes(w))),
  };
}

describe('the two builds', () => {
  let real: Awaited<ReturnType<typeof build>>;
  let demo: Awaited<ReturnType<typeof build>>;
  beforeAll(async () => {
    [real, demo] = await Promise.all([build('production'), build('demo')]);
  }, 120_000);
  afterAll(() => rmSync(out, { recursive: true, force: true }));

  it('the demo holds the mock, its data and its service worker', () => {
    expect(demo.found).toEqual(WORDS);
    expect(demo.names).toContain('mockServiceWorker.js');
  });

  it('the real product holds none of it', () => {
    expect(real.names).toContain('index.html');
    expect(real.found).toEqual([]);
    expect(real.names.filter((n) => /mock|msw|DevTools|DevNote/i.test(n))).toEqual([]);
  });
});
