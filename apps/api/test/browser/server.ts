// P8-T4: the real API for the browser tests (e2e/real). One of these runs beside each Playwright worker and
// gives every test its own copy of the database and its own API process: the
// built API, in one file (one-file.ts).
// They talk in lines of JSON: a command on stdin, its answer with the same id on stdout. When stdin closes,
// also after a crash of the worker, every API stops and every copy is removed.
import { type ChildProcess, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { isScenario } from '@venzini/sample-data/dataset';
import { appUrl, copyFor, query, remove } from './databases';
import { ONE_FILE } from './one-file';

type Command = { id: number; port: number } & (
  | { do: 'open'; scenario: string }
  | { do: 'start' }
  | { do: 'stop' }
  | { do: 'close' }
  | { do: 'logs' }
  | { do: 'sql'; text: string }
);

interface Running {
  database: string;
  api?: ChildProcess;
  /** What the API wrote to its log, one JSON object per line. */
  log: string[];
}

/** By port: the API of the test that runs, and the one prepared for the next test. */
const running = new Map<number, Running>();

async function start(port: number, own: Running): Promise<void> {
  const api = spawn(process.execPath, [ONE_FILE], {
    stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      DATABASE_URL: appUrl(own.database),
      JWT_SECRET: 'browser-tests-only-jwt-secret-plain-words',
      LOG_LEVEL: 'info',
    },
  });
  own.api = api;
  createInterface({ input: api.stdout }).on('line', (line) => own.log.push(line));
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (api.exitCode !== null) throw new Error('The API stopped at its start.');
    const up = await fetch(`http://127.0.0.1:${port}/api/v1/health`).then(
      (r) => r.ok,
      () => false,
    );
    if (up) return;
    await new Promise((done) => setTimeout(done, 50));
  }
  throw new Error('The API did not start in 30 s.');
}

async function stop(own: Running): Promise<void> {
  const api = own.api;
  own.api = undefined;
  if (!api || api.exitCode !== null || api.signalCode !== null) return;
  const gone = new Promise((done) => api.once('exit', done));
  api.kill();
  await gone;
}

async function close(port: number): Promise<void> {
  const own = running.get(port);
  if (!own) return;
  running.delete(port);
  await stop(own);
  await remove(own.database);
}

async function run(command: Command): Promise<unknown> {
  const { port } = command;
  if (command.do === 'open') {
    if (!isScenario(command.scenario)) throw new Error(`Unknown scenario ${command.scenario}.`);
    const own: Running = { database: await copyFor(command.scenario), log: [] };
    running.set(port, own);
    return start(port, own);
  }
  if (command.do === 'close') return close(port);
  const own = running.get(port);
  if (!own) throw new Error(`No API on port ${port}.`);
  if (command.do === 'start') return start(port, own);
  if (command.do === 'stop') return stop(own);
  if (command.do === 'logs') return own.log.map((line) => JSON.parse(line) as object);
  return query(own.database, command.text);
}

async function main(): Promise<void> {
  const open = new Set<Promise<void>>();
  for await (const line of createInterface({ input: process.stdin })) {
    const command = JSON.parse(line) as Command;
    const work = run(command).then(
      (rows) => console.log(JSON.stringify({ id: command.id, rows })),
      (error: unknown) =>
        console.log(JSON.stringify({ id: command.id, error: (error as Error).message })),
    );
    open.add(work);
    void work.finally(() => open.delete(work));
  }
  await Promise.all(open);
  await Promise.all([...running.keys()].map(close));
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error('The API of the browser tests failed.', error);
    process.exit(1);
  },
);
