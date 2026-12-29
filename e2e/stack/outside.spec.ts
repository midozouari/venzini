// What anybody can see of Venzini from outside, on both addresses: headers, hidden files, ports, TLS and the
// login limit behind the proxy (docs/security-checklist.md, items 4, 7, 12, 14, 23).
import { connect as connectTls } from 'node:tls';
import { type APIResponse, expect, test } from '@playwright/test';
import { compose, docker, PAGES, PASSWORD, PROJECT, SECURE_PAGES, setting } from './stack';

/** Headers that count for security, in the order they were sent: a double one shows up twice. */
const WATCHED = [
  'cache-control',
  'content-security-policy',
  'cross-origin-opener-policy',
  'cross-origin-resource-policy',
  'referrer-policy',
  'server',
  'strict-transport-security',
  'x-content-type-options',
  'x-frame-options',
  'x-powered-by',
];
const watched = (res: APIResponse) =>
  res
    .headersArray()
    .map((h) => [h.name.toLowerCase(), h.value.replace(/nonce-[0-9a-f]{32}/, 'nonce-…')])
    .filter(([name]) => WATCHED.includes(name!))
    .sort(([a], [b]) => a!.localeCompare(b!));

const tiles = 'https://tile.openstreetmap.org';
const common = (secure: boolean) => [
  ['cross-origin-opener-policy', 'same-origin'],
  ['cross-origin-resource-policy', 'same-origin'],
  ['referrer-policy', 'no-referrer'],
  ['server', 'nginx'],
  ...(secure ? [['strict-transport-security', 'max-age=31536000']] : []),
  ['x-content-type-options', 'nosniff'],
  ['x-frame-options', 'DENY'],
];

for (const address of [PAGES, SECURE_PAGES]) {
  const secure = address === SECURE_PAGES;
  test.describe(address, () => {
    test('the pages: every security header once, a new nonce each time', async ({ request }) => {
      const policy = `default-src 'self'; style-src 'self' 'nonce-…'; img-src 'self' data: ${tiles}; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`;
      const nonces = new Set<string>();
      for (const path of ['/', '/planner', '/history/some-entry']) {
        const res = await request.get(address + path);
        expect(res.status()).toBe(200);
        expect(watched(res)).toEqual([
          ['cache-control', 'no-store'],
          ['content-security-policy', policy],
          ...common(secure),
        ]);
        const nonce = /nonce="([0-9a-f]{32})"/.exec(await res.text())![1]!;
        expect(res.headers()['content-security-policy']).toContain(`'nonce-${nonce}'`);
        nonces.add(nonce);
      }
      expect(nonces.size).toBe(3);
    });

    test('the built files: kept for a year, compressed; an unknown one is an error', async ({
      request,
    }) => {
      const script = /src="(\/assets\/[^"]+\.js)"/.exec(await (await request.get(address)).text())!;
      const res = await request.get(address + script[1]!);
      expect(res.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
      expect(res.headers()['content-encoding']).toBe('gzip');
      const missing = await request.get(`${address}/assets/old-12345678.js`);
      expect(missing.status()).toBe(404);
      expect(missing.headers()['cache-control']).toBeUndefined();
      expect(missing.headers()['content-security-policy']).toBeDefined();
    });

    test('the API: every security header once', async ({ request }) => {
      const res = await request.get(`${address}/api/v1/health`);
      expect(res.status()).toBe(200);
      expect(watched(res)).toEqual([
        ['cache-control', 'no-store'],
        ['content-security-policy', expect.stringContaining("default-src 'self'")],
        ...common(secure),
      ]);
    });

    test('hidden files, source maps, Swagger and versions are not there', async ({ request }) => {
      const script = /\/assets\/[^"]+\.js/.exec(await (await request.get(address)).text())![0];
      for (const path of [
        '/.env',
        '/.env.production',
        '/%2eenv',
        '/.git/config',
        '/.git/HEAD',
        '/assets/.env',
        '/.vite/manifest.json',
        `${script}.map`,
        '/mockServiceWorker.js',
        '/nginx.conf',
        '/package.json',
        '/api/docs',
        '/api/docs-json',
      ]) {
        const res = await request.get(address + path);
        expect(res.status(), path).toBe(404);
        expect(await res.text(), path).not.toMatch(/nginx\/|sources|openapi/i);
      }
    });
  });
}

/** What the server answers to a client that knows only one TLS version; null when it refuses. */
const tls = (version: 'TLSv1' | 'TLSv1.1' | 'TLSv1.2' | 'TLSv1.3') =>
  new Promise<string | null>((done) => {
    const socket = connectTls({
      host: '127.0.0.1',
      port: Number(setting('WEB_HTTPS_PORT')),
      servername: 'localhost',
      minVersion: version,
      maxVersion: version,
      // The oldest versions need an old security level on the side of the client.
      ciphers: 'DEFAULT@SECLEVEL=0',
      rejectUnauthorized: false,
    });
    socket.once('secureConnect', () => {
      done(socket.getProtocol());
      socket.destroy();
    });
    socket.once('error', () => done(null));
  });

test('TLS 1.2 and 1.3 only', async () => {
  expect([await tls('TLSv1'), await tls('TLSv1.1')]).toEqual([null, null]);
  expect([await tls('TLSv1.2'), await tls('TLSv1.3')]).toEqual(['TLSv1.2', 'TLSv1.3']);
});

test('only the web container has open ports, and only on this computer', () => {
  const ids = compose(['ps', '--quiet']).split(/\s+/);
  const open = ids.flatMap((id) => {
    const [{ Name, HostConfig }] = JSON.parse(docker(['inspect', id])) as [
      { Name: string; HostConfig: { PortBindings: Record<string, { HostIp: string }[]> } },
    ];
    return Object.entries(HostConfig.PortBindings ?? {}).map(([port, [to]]) => [
      Name,
      port,
      to!.HostIp,
    ]);
  });
  expect(open.sort(([, a], [, b]) => a!.localeCompare(b!))).toEqual([
    [`/${PROJECT}-web-1`, '8080/tcp', '127.0.0.1'],
    [`/${PROJECT}-web-1`, '8443/tcp', '127.0.0.1'],
  ]);
});

test('a body over 1 MB is refused by nginx, one over 256 KB by the API with its own message', async ({
  request,
}) => {
  const send = (size: number) =>
    request.post(`${PAGES}/api/v1/auth/login`, {
      headers: { 'X-Requested-With': 'venzini' },
      data: { login: 'x'.repeat(size), password: 'x' },
    });
  const api = await send(300_000);
  expect(api.status()).toBe(413);
  expect(await api.json()).toMatchObject({ error: { code: 'ERR-VAL-02' } });
  const proxy = await send(1_100_000);
  expect(proxy.status()).toBe(413);
  expect(proxy.headers()['x-correlation-id']).toBeUndefined();
});

/** Logins sent from one more container, so from another address than this computer, each with a new false
 * address in every header that could carry one. Gives the status of each. */
function loginsFromAnotherAddress(count: number, user: string, password: string): number[] {
  const script = `
    const go = async () => {
      const out = [];
      for (let i = 0; i < ${count}; i++) {
        const fake = '203.0.113.' + i;
        const r = await fetch('http://web:8080/api/v1/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'venzini',
            'X-Forwarded-For': fake, 'X-Real-IP': fake, Forwarded: 'for=' + fake },
          body: JSON.stringify({ login: '${user}', password: '${password}' }),
        });
        out.push(r.status);
      }
      console.log(JSON.stringify(out));
    };
    go();`;
  const image = docker(['inspect', '--format', '{{.Config.Image}}', `${PROJECT}-api-1`]);
  return JSON.parse(
    docker(['run', '--rm', '--network', `${PROJECT}_default`, image, 'node', '-e', script]),
  ) as number[];
}

test('a flood from one address stops at nginx (SEC-P8-01)', async ({ request }) => {
  // Refused by the API before it counts them: only nginx can stop these.
  const all = await Promise.all(
    Array.from({ length: 1_500 }, () => request.post(`${PAGES}/api/v1/auth/logout`)),
  );
  const status = (n: number) => all.filter((r) => r.status() === n);
  expect(status(403).length).toBeGreaterThanOrEqual(200);
  expect(status(429).length).toBeGreaterThan(0);
  expect(status(429)[0]!.headers()['x-correlation-id']).toBeUndefined();
  expect(status(403).length + status(429).length).toBe(all.length);
});

test('each address has its own login limit, and a false address changes nothing', async ({
  request,
}) => {
  // Ten wrong passwords of one person, then the limit: every false address was ignored.
  expect(loginsFromAnotherAddress(11, 'omar.unknown', 'wrong-password')).toEqual([
    ...Array<number>(10).fill(401),
    429,
  ]);
  // Nobody else is blocked.
  const mine = await request.post(`${PAGES}/api/v1/auth/login`, {
    headers: { 'X-Requested-With': 'venzini' },
    data: { login: 'sara.m', password: PASSWORD },
  });
  expect(mine.status()).toBe(200);
});
