import type { IncomingMessage, ServerResponse } from 'node:http';
import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { stdTimeFunctions } from 'pino';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.schema';
import { HEALTH_ROUTE } from '../health/health.controller';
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

/**
 * Structured logging (SDD 6.3): nestjs-pino writes one JSON object per line to stdout.
 * The request line is OBS-L1; the correlation ID is bound to every line of the request.
 */
@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => ({
        pinoHttp: {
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
          // OBS-L1 request line: user ID and role stay null until authentication exists (Phase 3).
          // Successful container health checks (every few seconds) are not logged; failures are.
          customLogLevel: (req: IncomingMessage, res: ServerResponse, err?: Error) =>
            routeOf(req) === HEALTH_ROUTE && res.statusCode < 400 && !err ? 'silent' : 'info',
          customSuccessMessage: () => 'request completed',
          customErrorMessage: () => 'request completed',
          customSuccessObject: (req: IncomingMessage, res: ServerResponse, value: object) =>
            requestLine(req, res, value),
          customErrorObject: (
            req: IncomingMessage,
            res: ServerResponse,
            _err: Error,
            value: object,
          ) => requestLine(req, res, value),
        },
      }),
    }),
  ],
})
export class LoggingModule {}

/** The OBS-L1 fields only: no headers, no body, no query string. */
function requestLine(req: IncomingMessage, res: ServerResponse, value: object) {
  const responseTime = (value as { responseTime?: unknown }).responseTime;
  return {
    user_id: null,
    role: null,
    method: req.method,
    route: routeOf(req),
    status: res.statusCode,
    duration_ms: typeof responseTime === 'number' ? responseTime : null,
  };
}
