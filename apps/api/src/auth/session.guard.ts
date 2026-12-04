import type { IncomingMessage } from 'node:http';
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC } from '../core/security/public.decorator';
import { readCookie, SESSION_COOKIE } from '../core/security/session-cookie';
import { setSessionUser } from '../core/security/session-user';
import { SessionService } from './session.service';

/**
 * SessionGuard (SDD 6.1.2, 5.6.1), global: every endpoint needs a valid session unless it is marked
 * @Public() (API-01 login, API-P4 health). Missing, expired, tampered, revoked or idle → 401 ERR-AUTH-05.
 * Who may call which endpoint (@Roles, 403 ERR-AUTH-04) is RolesGuard's job (P3-T5).
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    const req = context.switchToHttp().getRequest<IncomingMessage>();
    const user = await this.sessions.authenticate(readCookie(req.headers.cookie, SESSION_COOKIE));
    setSessionUser(req, user);
    return true;
  }
}
