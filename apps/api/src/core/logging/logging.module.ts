import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import {
  type DestinationStream,
  multistream,
  destination as pinoDestination,
  stdTimeFunctions,
} from 'pino';
import pinoRoll from 'pino-roll';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.schema';
import { HEALTH_ROUTE } from '../health/health.controller';
import { logIdentityOf } from '../security/session-user';
import { correlationId } from './correlation';

/**
 * NFR-25 / SDD 6.3: removed from every log line, at the top level and one or two levels deep
 * (request and response headers, error context, bodies if ever logged).
 */
export const REDACT_PATHS = [
  'password',
  'password_hash',
  'passwordHash',
  'token',
  'jwt',
  'authorization',
  'cookie',
  '*.password',
  '*.password_hash',
  '*.passwordHash',
  '*.token',
  '*.jwt',
  '*.authorization',
  '*.cookie',
  '*.headers.authorization',
  '*.headers.cookie',
  '*.headers["set-cookie"]',
  'headers.authorization',
  'headers.cookie',
  'headers["set-cookie"]',
  // PostgreSQL quotes the refused row here ("Failing row contains (...)"): names, notes, password hashes (P7).
  // The error code and the constraint name stay.
  'err.meta.driverAdapterError.cause.detail',
];

/** The matched route pattern (e.g. /api/v1/plans/:id), or the path for unknown routes; never the query. */
export function routeOf(req: IncomingMessage): string {
  const express = req as IncomingMessage & {
    route?: { path?: unknown };
    baseUrl?: string;
    originalUrl?: string;
  };
  const pattern = express.route?.path;
  // Nest answers unknown routes through a catch-all pattern ("/api/v1*path"): log the real path then.
  if (typeof pattern === 'string' && !pattern.includes('*')) {
    return `${express.baseUrl ?? ''}${pattern}`;
  }
  return (express.originalUrl ?? req.url ?? '').split('?')[0] ?? '';
}

/** SDD 5.5.5: application logs 90 days. One file a day; a day over 50 MB has more, so a flood keeps fewer days. */
const LOG_FILES_KEPT = 90;

/** The newest 90 files stay, also those written before the last start of the API (SEC-P8-05). */
export function logFile(dir: string, size = '50m') {
  return pinoRoll({
    file: join(dir, 'api'),
    frequency: 'daily',
    // A day beyond this size goes on in the next file, so the logs never fill the disk (SEC-P8-01).
    size,
    dateFormat: 'yyyy-MM-dd',
    extension: '.log',
    symlink: process.platform !== 'win32', // Windows refuses a link to a normal user
    mkdir: true,
    sync: true,
    limit: { count: LOG_FILES_KEPT, removeOtherLogFiles: true },
  });
}

/**
 * Where log lines go: stdout always; with LOG_FILE_DIR (the api-logs volume in Docker, SDD 6.3) also a
 * daily file api.<date>.<n>.log, the newest 90 kept, with current.log pointing to today's file.
 */
async function destination(config: AppConfig): Promise<DestinationStream | undefined> {
  if (!config.logFileDir) return undefined;
  const file = await logFile(config.logFileDir);
  // Each stream accepts every level; the logger's own level (LOG_LEVEL) does the filtering.
  return multistream([
    { level: 'trace', stream: pinoDestination(1) },
    { level: 'trace', stream: file },
  ]);
}

/**
 * Structured logging (SDD 6.3): nestjs-pino writes one JSON object per line to stdout (and to the
 * api-logs volume when LOG_FILE_DIR is set). The request line is OBS-L1; the correlation ID is bound to
 * every line of the request.
 */
@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [APP_CONFIG],
      useFactory: async (config: AppConfig) => {
        const options = pinoOptions(config);
        const stream = await destination(config);
        return { pinoHttp: stream ? ([options, stream] as const) : options };
      },
    }),
  ],
})
export class LoggingModule {}

/** The pino-http options of the API; the API tests reuse them to capture log lines (same redaction). */
export function pinoOptions(config: AppConfig) {
  return {
    level: config.logLevel,
    base: undefined,
    timestamp: stdTimeFunctions.isoTime,
    formatters: { level: (label: string) => ({ level: label }) },
    redact: { paths: REDACT_PATHS, censor: '[Redacted]' },
    genReqId: correlationId,
    customAttributeKeys: { reqId: 'correlation_id' },
    // Bind only the correlation ID to the request's logger, not the whole request.
    quietReqLogger: true,
    quietResLogger: true,
    // pino-http adds the full req and res objects (headers included) to the request line even in
    // quiet mode; the request line carries only the OBS-L1 fields below, so drop them entirely.
    serializers: { req: () => undefined, res: () => undefined },
    // OBS-L1 request line: user ID and role are null for public endpoints and refused sessions.
    // Successful container health checks (every few seconds) are not logged; failures are.
    customLogLevel: (req: IncomingMessage, res: ServerResponse, err?: Error) =>
      routeOf(req) === HEALTH_ROUTE && res.statusCode < 400 && !err ? 'silent' : 'info',
    customSuccessMessage: () => 'request completed',
    customErrorMessage: () => 'request completed',
    customSuccessObject: (req: IncomingMessage, res: ServerResponse, value: object) =>
      requestLine(req, res, value),
    customErrorObject: (req: IncomingMessage, res: ServerResponse, _err: Error, value: object) =>
      requestLine(req, res, value),
  };
}

/** The OBS-L1 fields only: no headers, no body, no query string. */
function requestLine(req: IncomingMessage, res: ServerResponse, value: object) {
  const responseTime = (value as { responseTime?: unknown }).responseTime;
  return {
    // The caller once SessionGuard accepted the session; never the session ID or the token (NFR-25).
    ...logIdentityOf(req),
    method: req.method,
    route: routeOf(req),
    status: res.statusCode,
    duration_ms: typeof responseTime === 'number' ? responseTime : null,
  };
}
