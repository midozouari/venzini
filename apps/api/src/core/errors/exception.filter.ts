import type { IncomingMessage } from 'node:http';
import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException } from '@nestjs/common';
import {
  ERRORS,
  type ErrorBody,
  type ErrorCode,
  type ErrorLogLevel,
  formatMessage,
} from '@venzini/contracts';
import { PinoLogger } from 'nestjs-pino';
import { routeOf } from '../logging/logging.module';
import { logIdentityOf } from '../security/session-user';
import { VenziniError } from './venzini-error';

interface Resolved {
  code: ErrorCode;
  status: number;
  message: string;
  field?: string;
  details?: Record<string, unknown>;
  /** The unexpected error behind it: logged with its stack, never sent to the client. */
  cause?: unknown;
}

interface JsonResponse {
  status(code: number): { json(body: unknown): void };
}

/** Express body-parser marks an unreadable or oversized body with a `type`. */
function bodyParserType(exception: unknown): string | undefined {
  for (const candidate of [exception, (exception as { cause?: unknown } | null)?.cause]) {
    const type = (candidate as { type?: unknown } | null)?.type;
    if (typeof type === 'string') return type;
  }
  return undefined;
}

function fromCode(
  code: ErrorCode,
  params: Record<string, string | number> = {},
  extra: Partial<Resolved> = {},
): Resolved {
  return {
    code,
    status: ERRORS[code].status ?? 400,
    message: formatMessage(code, params),
    ...extra,
  };
}

/** The code of an error that Nest or Express raised itself; null for the unexpected ones. */
function codeOfHttp(exception: HttpException): ErrorCode | null {
  const status = exception.getStatus();
  // An unknown route (or method) is Nest's NotFoundException.
  if (status === 404) return 'ERR-API-01';
  if (status === 429) return 'ERR-API-02';
  // Express cannot decode an ID such as `%FF`, before any guard runs: no such page or row exists.
  if (status === 400 && exception.cause instanceof URIError) return 'ERR-API-01';
  return null;
}

/** Maps any thrown value to an SRS 14.2 code (SDD 6.2). */
function resolve(exception: unknown): Resolved {
  if (exception instanceof VenziniError) {
    return fromCode(exception.code, exception.params, {
      message: exception.text,
      ...(exception.field ? { field: exception.field } : {}),
      ...(exception.details ? { details: exception.details } : {}),
      ...(exception.cause === undefined ? {} : { cause: exception.cause }),
    });
  }
  const parserType = bodyParserType(exception);
  if (parserType === 'entity.parse.failed') {
    return fromCode('ERR-VAL-02', { field: 'Request body', rule: 'must be valid JSON' });
  }
  if (parserType === 'entity.too.large') {
    // Over the 256 KB limit: 413, the one place where the status differs from the code's usual 400
    // (no SRS 14.2 code has 413; recorded in docs/sdd-deviations.md).
    return fromCode('ERR-VAL-02', { field: 'Request body', rule: 'is too large' }, { status: 413 });
  }
  const httpCode = exception instanceof HttpException ? codeOfHttp(exception) : null;
  if (httpCode) return fromCode(httpCode);
  // Anything else is unexpected: generic ERR-SYS-01 text, details only in the log.
  return {
    code: 'ERR-SYS-01',
    status: 500,
    message: formatMessage('ERR-SYS-01', {}, 'unexpected'),
    cause: exception,
  };
}

/**
 * The one global exception filter (SDD 6.2): every error becomes the SDD 5.6.1 body
 * {"error": {code, message, field?, details?}} and is logged once as OBS-L2. Never a stack trace
 * in the response.
 */
@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  constructor(private readonly logger: PinoLogger) {
    logger.setContext('ExceptionFilter');
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<IncomingMessage>();
    const res = http.getResponse<JsonResponse>();
    const error = resolve(exception);

    // OBS-L2: code, level, route, user ID, correlation ID (bound by pino-http), safe context.
    const level: ErrorLogLevel = ERRORS[error.code].level;
    this.logger[level](
      {
        code: error.code,
        route: routeOf(req),
        method: req.method,
        user_id: logIdentityOf(req).user_id,
        status: error.status,
        ...(error.field ? { field: error.field } : {}),
        ...(error.details ? { details: error.details } : {}),
        ...(error.cause !== undefined ? { err: error.cause } : {}),
      },
      error.cause !== undefined ? 'unexpected error' : 'request failed',
    );

    const body: ErrorBody = {
      error: {
        code: error.code,
        message: error.message,
        ...(error.field ? { field: error.field } : {}),
        ...(error.details ? { details: error.details } : {}),
      },
    };
    res.status(error.status).json(body);
  }
}
