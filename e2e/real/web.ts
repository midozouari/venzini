// A small web server for one browser test: the built pages, and /api passed on to the API of the test. The
// real nginx is tested apart, in e2e/stack.
import { readFile } from 'node:fs/promises';
import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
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

async function toFile(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const path = normalize(decodeURIComponent(new URL(req.url!, 'http://localhost').pathname));
  const type = TYPES[extname(path)];
  const body = await readFile(join(DIST, type ? path : 'index.html')).catch(() => null);
  if (body) res.writeHead(200, { 'Content-Type': type ?? TYPES['.html'] }).end(body);
  else res.writeHead(404).end();
}

export interface Web {
  url: string;
  close(): Promise<void>;
}

export async function serve(apiPort: number): Promise<Web> {
  const answer = (req: IncomingMessage, res: ServerResponse) =>
    req.url!.startsWith('/api/') ? toApi(apiPort, req, res) : void toFile(req, res);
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
