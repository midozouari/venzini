import type { IncomingMessage } from 'node:http';
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Access, Role } from '@venzini/contracts';
import { VenziniError } from '../errors/venzini-error';
import { routeOf } from '../logging/logging.module';
import { ACCESS } from './roles.decorator';
import { SecurityLog } from './security-log';
import { sessionUserOf } from './session-user';

/** Whether a role may call a route with this access; no access at all means nobody (default deny). */
export function isAllowed(access: Access | undefined, role: Role | null): boolean {
  if (access === undefined) return false;
  if (access === 'public') return true;
  return role !== null && access.includes(role);
}

/** The access of the route that handles this request (method first, then its controller). */
export function accessOf(reflector: Reflector, context: ExecutionContext): Access | undefined {
  return reflector.getAllAndOverride<Access | undefined>(ACCESS, [
    context.getHandler(),
    context.getClass(),
  ]);
}

/**
 * RolesGuard (SDD 5.6.1, 6.1.1), global and last: the caller's role must be in the route's access from
 * @Roles('API-xx') (ENDPOINT_ACCESS in packages/contracts). A route without @Roles is refused to every role
 * (default deny). Refused → 403 ERR-AUTH-04 and the security event access.forbidden.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly security: SecurityLog,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<IncomingMessage>();
    const user = sessionUserOf(req);
    if (isAllowed(accessOf(this.reflector, context), user?.role ?? null)) return true;
    this.security.write('warn', 'access.forbidden', {
      user_id: user?.id ?? null,
      role: user?.role ?? null,
      method: req.method ?? 'GET',
      route: routeOf(req),
    });
    throw new VenziniError('ERR-AUTH-04');
  }
}
