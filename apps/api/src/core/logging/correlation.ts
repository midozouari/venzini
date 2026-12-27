import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { CORRELATION_HEADER } from '@venzini/contracts';

/**
 * An incoming X-Correlation-Id is reused only if it is short and plain (letters, digits, - _ . :),
 * so a client cannot inject line breaks or huge values into the logs.
 */
const SAFE_ID = /^[A-Za-z0-9._:-]{1,100}$/;

/**
 * SDD 5.6.1 / 6.3: accept the caller's correlation ID or create one, and return it on the response.
 * Used as pino-http's genReqId, so the same ID is bound to every log line of the request.
 */
export function correlationId(req: IncomingMessage, res: ServerResponse): string {
  const incoming = req.headers[CORRELATION_HEADER.toLowerCase()];
  const id = typeof incoming === 'string' && SAFE_ID.test(incoming) ? incoming : randomUUID();
  res.setHeader(CORRELATION_HEADER, id);
  return id;
}

/** The correlation ID of the request, for the decision log (SDD 5.5.5): `decide(@CorrelationId() id: string)`. */
export const CorrelationId = createParamDecorator(
  (_: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<IncomingMessage & { id: string }>().id,
);
