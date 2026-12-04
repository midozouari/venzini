import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Role } from '@venzini/contracts';

/** The caller of a request, set by SessionGuard once the session is valid. */
export interface SessionUser {
  readonly id: string;
  readonly fullName: string;
  readonly role: Role;
  /** Never logged (NFR-25); used only to end the session at logout. */
  readonly sessionId: string;
}

/** A symbol key, so the caller is never copied into a log line or a body by accident. */
const SESSION_USER = Symbol('venzini.sessionUser');

type WithSessionUser = { [SESSION_USER]?: SessionUser };

export function setSessionUser(req: object, user: SessionUser): void {
  (req as WithSessionUser)[SESSION_USER] = user;
}

/** The caller of this request, or null before (or without) a valid session. */
export function sessionUserOf(req: object): SessionUser | null {
  return (req as WithSessionUser)[SESSION_USER] ?? null;
}

/** OBS-L1 / OBS-L2: the user ID and role for a log line, never the session ID or the token (NFR-25). */
export function logIdentityOf(req: object): { user_id: string | null; role: Role | null } {
  const user = sessionUserOf(req);
  return { user_id: user?.id ?? null, role: user?.role ?? null };
}

/** The caller in a controller of a protected endpoint: `me(@CurrentUser() user: SessionUser)`. */
export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): SessionUser => {
    const user = sessionUserOf(ctx.switchToHttp().getRequest<object>());
    // SessionGuard runs first on every protected endpoint; reaching here without a user is a bug.
    if (!user) throw new Error('CurrentUser used on an endpoint without a session');
    return user;
  },
);
