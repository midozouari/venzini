// A small web server for one browser test: the built pages, and /api passed on to the API of the test. The
// real nginx is tested apart, in e2e/stack.
import { readdirSync, readFileSync } from 'node:fs';
import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIST = fileURLToPath(new URL('../../apps/web/dist', import.meta.url));
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

function toApi(apiPort: number, req: IncomingMessage, res: ServerResponse): void {
  const { url: path, method, headers } = req;
  const onward = request({ host: '127.0.0.1', port: apiPort, path, method, headers }, (answer) => {
    res.writeHead(answer.statusCode!, answer.headers);
    answer.pipe(res);
  });
  // A stopped API: an answer without X-Correlation-Id, as from nginx.
  onward.on('error', () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
  req.pipe(onward);
}

/** Every file of the build, read once: a request only chooses one of them, it never names a path. */
const readBuild = () =>
  new Map<string, Buffer>(
    readdirSync(DIST, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => {
        const file = join(f.parentPath, f.name);
        return [`/${relative(DIST, file).replaceAll('\\', '/')}`, readFileSync(file)] as const;
      }),
  );

let build: Map<string, Buffer> | undefined;

function toFile(own: Map<string, Buffer>, req: IncomingMessage, res: ServerResponse): void {
  build ??= readBuild();
  const { pathname } = new URL(req.url!, 'http://localhost');
  // An address without a file name is a page, and every page is index.html.
  const wanted = TYPES[extname(pathname)] ? pathname : '/index.html';
  for (const [path, body] of [...own, ...build])
    if (path === wanted) {
      res.writeHead(200, { 'Content-Type': TYPES[extname(path)] ?? 'text/plain' }).end(body);
      return;
    }
  res.writeHead(404).end();
}

export interface Web {
  url: string;
  /** Files of this server alone, beside those of the build: address and content. */
  own: Map<string, Buffer>;
  close(): Promise<void>;
}

export async function serve(apiPort: number): Promise<Web> {
  const own = new Map<string, Buffer>();
  const answer = (req: IncomingMessage, res: ServerResponse) =>
    req.url!.startsWith('/api/') ? toApi(apiPort, req, res) : toFile(own, req, res);
  const listen = (port: number, host: string) =>
    new Promise<ReturnType<typeof createServer>>((done, failed) => {
      const server = createServer(answer).once('error', failed);
      server.listen(port, host, () => done(server));
    });
  const four = await listen(0, '127.0.0.1');
  const { port } = four.address() as AddressInfo;
  // A browser may try the IPv6 address of "localhost" first, and lose time when nobody answers there.
  const six = await listen(port, '::1').catch(() => null);
  return {
    url: `http://localhost:${port}`,
    own,
    close: async () => {
      for (const server of [four, six]) {
        if (!server) continue;
        const closed = new Promise((done) => server.close(done));
        server.closeAllConnections();
        await closed;
      }
    },
  };
}
