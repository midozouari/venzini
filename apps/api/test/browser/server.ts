// P8-T2: the real API for one browser test file (e2e/real), with its own database schema and the sample data,
// never the dev data. It runs the built API (dist/main.js) as a customer would.
// The browser tests talk to it in lines of JSON: a command on stdin, one answer on stdout. When stdin closes,
// also after a crash of the test run, the API stops and the schema is dropped.
import { type ChildProcess, spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { Client } from 'pg';
import { isScenario } from '@venzini/sample-data/dataset';
import { seed } from '../../prisma/seed-core';
import { TestSchema } from '../support/test-schema';

type Command = { do: 'start' } | { do: 'stop' } | { do: 'sql'; text: string };

/** The password of every sample account here; e2e/real/fixtures.ts types it. */
const DEMO_PASSWORD = 'test-demo-password';

const port = Number(process.argv[2]);
const scenario = process.argv[3] ?? 'SC-01';
const health = `http://localhost:${port}/api/v1/health`;
const schema = new TestSchema();
let api: ChildProcess | undefined;

async function start(): Promise<void> {
  api = spawn(process.execPath, [resolve(__dirname, '../../dist/main.js')], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      DATABASE_URL: schema.apiUrl,
      JWT_SECRET: 'browser-tests-only-jwt-secret-plain-words',
      LOG_LEVEL: 'silent',
    },
  });
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (api.exitCode !== null) throw new Error('The API stopped at its start.');
    if (
      await fetch(health).then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error('The API did not start in 30 s.');
}

async function stop(): Promise<void> {
  const running = api;
  api = undefined;
  if (!running || running.exitCode !== null) return;
  const gone = new Promise((done) => running.once('exit', done));
  running.kill();
  await gone;
}

async function sql(text: string): Promise<unknown[]> {
  const client = new Client({ connectionString: schema.ownerUrl });
  await client.connect();
  try {
    return (await client.query(text)).rows;
  } finally {
    await client.end();
  }
}

function run(command: Command): Promise<unknown> {
  if (command.do === 'start') return start();
  if (command.do === 'stop') return stop();
  return sql(command.text);
}

const answer = (value: object) => console.log(JSON.stringify(value));

async function main(): Promise<void> {
  if (!isScenario(scenario)) throw new Error(`Unknown scenario ${scenario}.`);
  try {
    await schema.create();
    await seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD, scenario });
    await start();
    answer({ ok: true });
    for await (const line of createInterface({ input: process.stdin })) {
      try {
        answer({ ok: true, rows: await run(JSON.parse(line) as Command) });
      } catch (error) {
        answer({ ok: false, error: (error as Error).message });
      }
    }
  } finally {
    await stop();
    await schema.drop();
  }
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error('The API of the browser tests failed.', error);
    process.exit(1);
  },
);
