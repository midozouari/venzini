import type { IncomingMessage } from 'node:http';
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { CSRF_HEADER, CSRF_VALUE } from '@venzini/contracts';
import { VenziniError } from '../errors/venzini-error';
import { routeOf } from '../logging/logging.module';
import { SecurityLog } from './security-log';
import { logIdentityOf } from './session-user';

/** Methods that change something; GET, HEAD and OPTIONS are exempt. */
const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Node gives header names in lower case. */
const HEADER = CSRF_HEADER.toLowerCase();

/** The exact header check, kept apart so it can be tested without a request. */
export function passesCsrfCheck(method: string, header: string | string[] | undefined): boolean {
  return !STATE_CHANGING.has(method.toUpperCase()) || header === CSRF_VALUE;
}

/**
 * CsrfGuard (SDD 5.6.1, 6.1.4), global and first: every POST, PUT, PATCH and DELETE, login included, must
 * carry `X-Requested-With: venzini` (name in any case, value exact). A cross-site form cannot set it, and
 * a cross-site script cannot either without CORS, which stays off. Missing or different → 403
 * ERR-AUTH-06 and the security event csrf.refused.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private readonly security: SecurityLog) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<IncomingMessage & { ip?: string }>();
    const method = req.method ?? 'GET';
    if (passesCsrfCheck(method, req.headers[HEADER])) return true;
    this.security.write('warn', 'csrf.refused', {
      user_id: logIdentityOf(req).user_id,
      method,
      route: routeOf(req),
      ip: req.ip ?? null,
    });
    throw new VenziniError('ERR-AUTH-06');
  }
}
