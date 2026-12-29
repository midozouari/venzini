import type { IncomingMessage } from 'node:http';
import { once, type EventEmitter } from 'node:events';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { logFile, REDACT_PATHS, routeOf } from './logging.module';

function request(fields: Record<string, unknown>): IncomingMessage {
  return fields as unknown as IncomingMessage;
}

describe('routeOf (OBS-L1 "route")', () => {
  it('logs the matched route pattern, not the concrete path', () => {
    const req = request({
      route: { path: '/api/v1/plans/:id' },
      baseUrl: '',
      originalUrl: '/api/v1/plans/PL-2211?expand=1',
    });
    expect(routeOf(req)).toBe('/api/v1/plans/:id');
  });

  it("logs the real path when Nest's catch-all pattern answered (unknown route)", () => {
    const req = request({ route: { path: '/api/v1*path' }, originalUrl: '/api/v1/nope?x=1' });
    expect(routeOf(req)).toBe('/api/v1/nope');
  });

  it('never logs the query string', () => {
    expect(routeOf(request({ originalUrl: '/api/v1/x?token=secret&a=1' }))).toBe('/api/v1/x');
    expect(routeOf(request({ url: '/raw?password=1' }))).toBe('/raw');
  });

  it('falls back to an empty route when nothing is known', () => {
    expect(routeOf(request({}))).toBe('');
  });
});

describe('REDACT_PATHS (NFR-25)', () => {
  it.each(['password', 'password_hash', 'authorization', 'cookie', 'token', 'jwt'])(
    'covers %s at the top level and one level deep',
    (field) => {
      expect(REDACT_PATHS).toContain(field);
      expect(REDACT_PATHS).toContain(`*.${field}`);
    },
  );

  it('a real pino logger with these paths prints [Redacted] instead of the secrets', () => {
    const lines: string[] = [];
    const logger = pino(
      { redact: { paths: REDACT_PATHS, censor: '[Redacted]' } },
      { write: (line: string) => lines.push(line) },
    );
    logger.info(
      {
        headers: { authorization: 'Bearer TOKEN-123', cookie: 'vz_session=COOKIE-456', host: 'x' },
        user: { password: 'PW-789', password_hash: 'HASH-000' },
        token: 'JWT-111',
      },
      'redaction check',
    );
    const output = lines.join('');
    for (const secret of ['TOKEN-123', 'COOKIE-456', 'PW-789', 'HASH-000', 'JWT-111']) {
      expect(output).not.toContain(secret);
    }
    const line = JSON.parse(output);
    expect(line.headers).toEqual({ authorization: '[Redacted]', cookie: '[Redacted]', host: 'x' });
    expect(line.user).toEqual({ password: '[Redacted]', password_hash: '[Redacted]' });
  });

  it('covers request and response headers', () => {
    expect(REDACT_PATHS).toEqual(
      expect.arrayContaining([
        '*.headers.authorization',
        '*.headers.cookie',
        '*.headers["set-cookie"]',
      ]),
    );
  });
});

describe('the log files (SDD 5.5.5, SEC-P8-05)', () => {
  it('the newest 90 stay, and the files of an earlier start count too', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'venzini-logs-'));
    const old = Array.from({ length: 95 }, (_, i) => `api.2026-01-01.${i + 1}.log`);
    for (const name of old) writeFileSync(join(dir, name), 'x');
    const file = (await logFile(dir, '1k')) as unknown as EventEmitter & {
      write(line: string): void;
      end(): void;
    };
    try {
      const cleaned = once(file, 'cleanup-complete');
      file.write(`${'x'.repeat(2_000)}\n`);
      await cleaned;
      const left = readdirSync(dir).filter((name) => name.startsWith('api.'));
      expect(left).toHaveLength(90);
      expect(left).not.toContain(old[0]);
      expect(left).toContain(old[94]);
    } finally {
      file.end();
      await once(file, 'close');
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
