import { type ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard, type ThrottlerRequest } from '@nestjs/throttler';
import { RATE_LIMIT, type RateLimitName } from './rate-limit';
import { sessionUserOf } from './session-user';

/** Who a request is counted against: the user once logged in, otherwise the IP (distinct prefixes). */
export function trackerOf(req: object & { ip?: string }): string {
  const user = sessionUserOf(req);
  return user ? `user:${user.id}` : `ip:${req.ip ?? 'unknown'}`;
}

/**
 * RateLimitGuard (SDD 5.6.1), global, after SessionGuard so a logged-in caller is counted by user ID.
 * Each route uses exactly one throttler: the one named by @RateLimit (login, plan), otherwise `default`.
 * One count per user or IP for the whole API, not per route. Over the limit → ThrottlerException (429),
 * which the exception filter turns into ERR-API-02. req.ip is the direct peer, or behind nginx the
 * address nginx gives (TRUSTED_PROXIES, app.setup.ts).
 */
@Injectable()
export class RateLimitGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    return trackerOf(req as { ip?: string });
  }

  protected override generateKey(
    _context: ExecutionContext,
    tracker: string,
    name: string,
  ): string {
    return `${name}:${tracker}`;
  }

  protected override async handleRequest(request: ThrottlerRequest): Promise<boolean> {
    if (request.throttler.name !== this.chosenThrottler(request.context)) return true;
    return super.handleRequest(request);
  }

  private chosenThrottler(context: ExecutionContext): RateLimitName {
    return (
      this.reflector.getAllAndOverride<RateLimitName | undefined>(RATE_LIMIT, [
        context.getHandler(),
        context.getClass(),
      ]) ?? 'default'
    );
  }
}
