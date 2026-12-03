import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { SignJWT } from 'jose';
import { Clock } from '../core/clock/clock';
import { APP_CONFIG } from '../core/config/config.module';
import type { AppConfig } from '../core/config/config.schema';
import type { VerifiedUser } from './auth.service';
import { SessionRepository } from './session.repository';

/** Where a login came from, kept on the session row for the security log (TBL-02). */
export interface ClientInfo {
  ip?: string | undefined;
  userAgent?: string | undefined;
}

/** A started session: the signed token for the cookie and how long it lives. */
export interface StartedSession {
  sessionId: string;
  token: string;
  maxAgeMs: number;
}

/** TBL-02 user_agent is varchar(200). */
const USER_AGENT_MAX = 200;

/**
 * Sessions (SDD 6.1.2, ADR-06, NFR-22): a session row plus a JWT that points at it. The JWT is HS256 with
 * JWT_SECRET and holds only sub (user ID), role and sid (session ID), plus the standard iat and exp; it
 * lives 12 hours at most. The row is what makes logout, deactivation and the idle limit work at once
 * (P3-T4), since a signed token alone cannot be withdrawn.
 */
@Injectable()
export class SessionService {
  static readonly MAX_LIFETIME_S = 12 * 60 * 60;

  private readonly key: Uint8Array;

  constructor(
    private readonly sessions: SessionRepository,
    private readonly clock: Clock,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.key = new TextEncoder().encode(config.jwtSecret);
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
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(user.id)
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + SessionService.MAX_LIFETIME_S)
      .sign(this.key);
    return { sessionId, token, maxAgeMs: SessionService.MAX_LIFETIME_S * 1000 };
  }
}
