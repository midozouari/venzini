import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Role } from '@venzini/contracts';
import { errors as joseErrors, jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import { Clock } from '../core/clock/clock';
import { APP_CONFIG } from '../core/config/config.module';
import type { AppConfig } from '../core/config/config.schema';
import { VenziniError } from '../core/errors/venzini-error';
import type { SessionUser } from '../core/security/session-user';
import type { UserRole } from '../generated/prisma/enums';
import { SessionRepository } from './session.repository';

/** The checked account: its ID, name and role only, never the hash. */
export interface VerifiedUser {
  id: string;
  fullName: string;
  role: UserRole;
}

/** Where a login came from, kept on the session row for the security log (TBL-02). */
export interface ClientInfo {
  ip?: string;
  userAgent?: string;
}

/** A started session: the signed token for the cookie and how long it lives. */
interface StartedSession {
  sessionId: string;
  token: string;
  maxAgeMs: number;
}

/** TBL-02 user_agent is varchar(200). */
const USER_AGENT_MAX = 200;

const MINUTE_MS = 60_000;

/** The only algorithm accepted (SDD 6.1.2): alg "none" and every other algorithm are refused. */
const ALGORITHM = 'HS256';

/** The claims a session token must carry; IDs are checked before they reach a uuid column. */
const TokenClaims = z.object({ sub: z.guid(), sid: z.guid(), role: Role });

/** Why a session was refused: only for the security log (OBS-L3), never sent to the client. */
type SessionRefusalReason =
  | 'missing'
  | 'invalid'
  | 'unknown'
  | 'revoked'
  | 'other_user'
  | 'inactive'
  | 'role_mismatch'
  | 'idle'
  | 'max_lifetime';

/**
 * Every refusal of a session is the same 401 ERR-AUTH-05 for the client (SDD 5.6.1), whatever the reason;
 * the reason and the user (when known) are kept for SessionGuard's security event.
 */
export class SessionRefused extends VenziniError {
  constructor(
    readonly reason: SessionRefusalReason,
    readonly userId: string | null = null,
  ) {
    super('ERR-AUTH-05');
  }
}

/** The subject of an expired but correctly signed token, when it is a valid user ID. */
function subjectOf(error: InstanceType<typeof joseErrors.JWTExpired>): string | null {
  const sub = z.guid().safeParse(error.payload.sub);
  return sub.success ? sub.data : null;
}

/**
 * Sessions (SDD 6.1.2, ADR-06, NFR-22): a session row plus a JWT that points at it. The JWT is HS256 with
 * JWT_SECRET and holds only sub (user ID), role and sid (session ID), plus the standard iat and exp; it
 * lives 12 hours at most. The row is what makes logout, deactivation and the idle limit work at once
 * (P3-T4), since a signed token alone cannot be withdrawn.
 */
@Injectable()
export class SessionService {
  static readonly MAX_LIFETIME_S = 12 * 60 * 60;
  /** last_seen_at is written at most once a minute (SDD 6.1.2). */
  static readonly TOUCH_AFTER_MS = MINUTE_MS;

  private readonly key: Uint8Array;
  private readonly idleLimitMs: number;

  constructor(
    private readonly sessions: SessionRepository,
    private readonly clock: Clock,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.key = new TextEncoder().encode(config.jwtSecret);
    this.idleLimitMs = config.sessionIdleMin * MINUTE_MS;
  }

  /** Stores the session row and signs its token. */
  async start(user: VerifiedUser, client: ClientInfo = {}): Promise<StartedSession> {
    const now = this.clock.now();
    const sessionId = randomUUID();
    await this.sessions.create({
      id: sessionId,
      userId: user.id,
      at: now,
      ip: client.ip || null,
      userAgent: client.userAgent ? client.userAgent.slice(0, USER_AGENT_MAX) : null,
    });
    const issuedAt = Math.floor(now.getTime() / 1000);
    const token = await new SignJWT({ role: user.role, sid: sessionId })
      .setProtectedHeader({ alg: ALGORITHM, typ: 'JWT' })
      .setSubject(user.id)
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + SessionService.MAX_LIFETIME_S)
      .sign(this.key);
    return { sessionId, token, maxAgeMs: SessionService.MAX_LIFETIME_S * 1000 };
  }

  /**
   * SessionGuard's check of one request (SDD 6.1.2, NFR-22). Refused with ERR-AUTH-05 when the token is
   * missing, not HS256, badly signed, expired (12 h) or incomplete, or when its session is unknown,
   * revoked, of another user, of a deactivated account, or idle for SESSION_IDLE_MIN minutes or more.
   * A valid session's last_seen_at is written when it is at least a minute old.
   */
  async authenticate(token: string | undefined): Promise<SessionUser> {
    if (!token) throw new SessionRefused('missing');
    const now = this.clock.now();
    const claims = await this.verify(token, now);
    const session = await this.sessions.find(claims.sid);
    if (!session) throw new SessionRefused('unknown', claims.sub);
    if (session.userId !== claims.sub) throw new SessionRefused('other_user', claims.sub);
    if (session.revokedAt !== null) throw new SessionRefused('revoked', claims.sub);
    if (session.user.status !== 'active') throw new SessionRefused('inactive', claims.sub);
    // Defence in depth (P3-T9): the role in the token must still be the account's role. A role change
    // already revokes every session (P3-T6); this also refuses a validly signed token with another role.
    if (session.user.role !== claims.role) throw new SessionRefused('role_mismatch', claims.sub);
    if (now.getTime() - session.lastSeenAt.getTime() >= this.idleLimitMs) {
      throw new SessionRefused('idle', claims.sub);
    }
    if (now.getTime() - session.lastSeenAt.getTime() >= SessionService.TOUCH_AFTER_MS) {
      await this.sessions.touch(claims.sid, now);
    }
    return {
      id: claims.sub,
      fullName: session.user.fullName,
      role: claims.role,
      sessionId: claims.sid,
    };
  }

  /** API-02: revokes the session, so its token stops working at once even before it expires. */
  async end(sessionId: string): Promise<void> {
    await this.sessions.revoke(sessionId, this.clock.now());
  }

  private async verify(token: string, now: Date): Promise<z.infer<typeof TokenClaims>> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        algorithms: [ALGORITHM],
        currentDate: now,
        requiredClaims: ['sub', 'sid', 'role', 'iat', 'exp'],
      });
      return TokenClaims.parse(payload);
    } catch (error) {
      // Past the 12 h exp (the signature was checked first, so the subject can be trusted).
      if (error instanceof joseErrors.JWTExpired) {
        throw new SessionRefused('max_lifetime', subjectOf(error));
      }
      throw new SessionRefused('invalid');
    }
  }
}
