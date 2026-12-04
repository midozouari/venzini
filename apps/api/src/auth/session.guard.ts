import type { IncomingMessage } from 'node:http';
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { routeOf } from '../core/logging/logging.module';
import { accessOf } from '../core/security/roles.guard';
import { SecurityLog } from '../core/security/security-log';
import { readCookie, SESSION_COOKIE } from '../core/security/session-cookie';
import { setSessionUser } from '../core/security/session-user';
import { SessionRefused, SessionService } from './session.service';

/**
 * SessionGuard (SDD 6.1.2, 5.6.1), global, after CsrfGuard: every endpoint needs a valid session unless
 * its access is 'public' (@Roles('API-01'), @Roles('API-P4')). Missing, expired, tampered, revoked or idle
 * → 401 ERR-AUTH-05, the same for every reason; the reason goes only to the security log (OBS-L3).
 * Who may call which endpoint (403 ERR-AUTH-04) is RolesGuard's job.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly security: SecurityLog,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (accessOf(this.reflector, context) === 'public') return true;
    const req = context.switchToHttp().getRequest<IncomingMessage & { ip?: string }>();
    try {
      setSessionUser(
        req,
        await this.sessions.authenticate(readCookie(req.headers.cookie, SESSION_COOKIE)),
      );
      return true;
    } catch (error) {
      if (error instanceof SessionRefused) this.logRefusal(error, req);
      throw error;
    }
  }

  private logRefusal(error: SessionRefused, req: IncomingMessage & { ip?: string }): void {
    const fields = {
      user_id: error.userId,
      reason: error.reason,
      route: routeOf(req),
      ip: req.ip ?? null,
    };
    if (error.reason === 'idle' || error.reason === 'max_lifetime') {
      this.security.write('info', 'session.expired', fields);
    } else {
      this.security.write(error.reason === 'missing' ? 'info' : 'warn', 'session.refused', fields);
    }
  }
}
