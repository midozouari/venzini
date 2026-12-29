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

// The settings of this computer (its shell or its .env) must never reach the test stack.
const names: string[] = readFileSync(envFile, 'utf8').match(/^[A-Z_]+(?==)/gm) ?? [];
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !names.includes(k)));

export function docker(args: string[], show = false): string {
  const out = execFileSync('docker', args, {
    cwd: root,
    env,
    encoding: 'utf8',
    maxBuffer: 50_000_000,
    stdio: ['ignore', show ? 'inherit' : 'pipe', show ? 'inherit' : 'pipe'],
  });
  return (out ?? '').trim();
}

export const compose = (args: string[], show = false) =>
  docker(['compose', '-p', PROJECT, '--env-file', envFile, ...args], show);

/** The one command that starts Venzini, as in the README. */
export const start = (show = false) =>
  compose(['up', '-d', '--build', '--wait', '--wait-timeout', '180', 'web'], show);
