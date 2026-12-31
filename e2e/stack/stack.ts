// The throwaway stack of these tests: the same docker-compose.yml as the product, under another name.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const envFile = fileURLToPath(new URL('./test.env', import.meta.url));

/** The value of one setting in test.env. */
export function setting(name: string): string {
  const line = readFileSync(envFile, 'utf8')
    .split(/\r?\n/)
    .find((l) => l.startsWith(`${name}=`));
  if (!line) throw new Error(`${name} is missing in e2e/stack/test.env`);
  return line.slice(name.length + 1);
}

export const PAGES = `http://localhost:${setting('WEB_PORT')}`;
export const SECURE_PAGES = `https://localhost:${setting('WEB_HTTPS_PORT')}`;
export const PASSWORD = setting('DEMO_PASSWORD');
export const PROJECT = 'venzini-test';

// E2E_STACK_IMAGES=release tests the images of docker-compose.release.yml that are already on this machine: the
// release builds them once, tests them here and publishes the same ones (.github/workflows/release.yml).
const RELEASE = process.env.E2E_STACK_IMAGES === 'release';
const files = RELEASE ? ['-f', 'docker-compose.yml', '-f', 'docker-compose.release.yml'] : [];

// The settings of this computer (its shell or its .env) must never reach the test stack.
const names: string[] = readFileSync(envFile, 'utf8').match(/^[A-Z_]+(?==)/gm) ?? [];
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !names.includes(k)));

interface Run {
  show?: boolean;
  /** For the standard input of the command. */
  input?: string;
  /** Settings that win over those of test.env. */
  settings?: Record<string, string>;
}

function run(args: string[], { show = false, input, settings }: Run = {}): string {
  const out = execFileSync('docker', args, {
    cwd: root,
    env: { ...env, ...settings },
    encoding: 'utf8',
    maxBuffer: 50_000_000,
    ...(input === undefined ? {} : { input }),
    stdio: [
      input === undefined ? 'ignore' : 'pipe',
      show ? 'inherit' : 'pipe',
      show ? 'inherit' : 'pipe',
    ],
  });
  return (out ?? '').trim();
}

export const docker = (args: string[], show = false) => run(args, { show });

export const compose = (args: string[], show = false) =>
  docker(['compose', '-p', PROJECT, '--env-file', envFile, ...files, ...args], show);

/** The one command that starts Venzini, as in the README. */
export const start = (show = false) =>
  compose(
    ['up', '-d', ...(RELEASE ? [] : ['--build']), '--wait', '--wait-timeout', '180', 'web'],
    show,
  );

/** A second stack beside the first one, from the same images but without the sample data: an empty database. */
export const EMPTY = { address: 'http://localhost:18081', project: `${PROJECT}-empty` };
export const composeEmpty = (args: string[], input?: string) =>
  run(['compose', '-p', EMPTY.project, '--env-file', envFile, ...files, ...args], {
    input,
    settings: { SEED_ON_START: 'false', WEB_PORT: '18081', WEB_HTTPS_PORT: '18444' },
  });
