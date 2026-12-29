// The APIs of one Playwright worker: apps/api/test/browser/server.ts, a process beside the worker, makes the
// databases and starts the APIs. The next one is prepared while a test runs, so no test waits for it.
import { type ChildProcess, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

type Rows = Record<string, unknown>[];
type Reply = { id: number; rows?: Rows; error?: string };

export interface Api {
  port: number;
  scenario: string;
  ready: Promise<unknown>;
}

export class Apis {
  private readonly helper: ChildProcess;
  private readonly waiting = new Map<number, (reply: Reply) => void>();
  private id = 0;
  private slot = 0;
  private next?: Api;

  constructor(private readonly firstPort: number) {
    this.helper = spawn(
      process.execPath,
      ['node_modules/tsx/dist/cli.mjs', 'test/browser/server.ts'],
      {
        cwd: fileURLToPath(new URL('../../apps/api', import.meta.url)),
        stdio: ['pipe', 'pipe', 'inherit'],
      },
    );
    createInterface({ input: this.helper.stdout! }).on('line', (line) => {
      const reply = JSON.parse(line) as Reply;
      this.waiting.get(reply.id)?.(reply);
      this.waiting.delete(reply.id);
    });
    this.helper.once('exit', () => {
      for (const [id, answer] of this.waiting)
        answer({ id, error: 'The test server has stopped.' });
    });
  }

  ask(port: number, command: { do: string; scenario?: string; text?: string }): Promise<Rows> {
    const id = ++this.id;
    return new Promise((done, failed) => {
      this.waiting.set(id, (r) => (r.error ? failed(new Error(r.error)) : done(r.rows ?? [])));
      this.helper.stdin!.write(`${JSON.stringify({ id, port, ...command })}\n`);
    });
  }

  private prepare(scenario: string): Api {
    // Two at most live at the same time; a port rests before it is used again.
    const port = this.firstPort + (this.slot++ % 10);
    const ready = this.ask(port, { do: 'open', scenario });
    // The test that takes it sees the error.
    ready.catch(() => undefined);
    return { port, scenario, ready };
  }

  async take(scenario: string): Promise<Api> {
    let own = this.next;
    if (own && own.scenario !== scenario) {
      await this.close(own);
      own = undefined;
    }
    own ??= this.prepare(scenario);
    this.next = undefined;
    await own.ready;
    this.next = this.prepare(scenario);
    return own;
  }

  async close(api: Api): Promise<void> {
    await api.ready.catch(() => undefined);
    await this.ask(api.port, { do: 'close' });
  }

  /** The helper stops its APIs and removes its databases before it ends. */
  async end(): Promise<void> {
    const gone = new Promise((done) => this.helper.once('exit', done));
    this.helper.stdin!.end();
    if (this.helper.exitCode === null) await gone;
  }
}
