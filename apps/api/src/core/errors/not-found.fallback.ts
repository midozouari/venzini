import type { IncomingMessage, ServerResponse } from 'node:http';
import { type ErrorBody, formatMessage } from '@venzini/contracts';
import { PinoLogger } from 'nestjs-pino';
import { correlationId } from '../logging/correlation';

/**
 * Last handler of the HTTP server: a path outside /api/v1 that nothing else answered (including
 * /api/docs in production) gets ERR-API-01 in the SDD 5.6.1 error body with an X-Correlation-Id,
 * instead of Express's HTML page. Paths inside /api/v1 never reach it: the exception filter answers them.
 * The request logging middleware covers only /api/v1, so this handler writes its own OBS-L2 and OBS-L1
 * lines.
 */
export function notFoundFallback(req: IncomingMessage, res: ServerResponse): void {
  const started = Date.now();
  const id = correlationId(req, res);
  const route = (req.url ?? '').split('?')[0] ?? '';
  const body: ErrorBody = { error: { code: 'ERR-API-01', message: formatMessage('ERR-API-01') } };
  res.statusCode = 404;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));

  const log = PinoLogger.root.child({ correlation_id: id });
  log.info(
    {
      context: 'NotFoundFallback',
      code: 'ERR-API-01',
      route,
      method: req.method,
      user_id: null,
      status: 404,
    },
    'request failed',
  );
  log.info(
    {
      user_id: null,
      role: null,
      method: req.method,
      route,
      status: 404,
      duration_ms: Date.now() - started,
    },
    'request completed',
  );
}
