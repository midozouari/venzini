import { Injectable } from '@nestjs/common';
import { PrismaService } from '../core/prisma/prisma.service';
import type { Prisma } from '../generated/prisma/client';
import type { UserRole, UserStatus } from '../generated/prisma/enums';

/** A new row of TBL-02 session. */
export interface NewSessionRow {
  id: string;
  userId: string;
  at: Date;
  ip: string | null;
  userAgent: string | null;
}

/** A session row with the account fields SessionGuard checks. */
export interface StoredSession {
  userId: string;
  lastSeenAt: Date;
  revokedAt: Date | null;
  user: { fullName: string; status: UserStatus; role: UserRole };
}

/** TBL-02 session (owner AUTH): created at login, read and touched on each request, revoked at logout. */
@Injectable()
export class SessionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(row: NewSessionRow): Promise<void> {
    await this.prisma.session.create({
      data: {
        id: row.id,
        user_id: row.userId,
        last_seen_at: row.at,
        ip: row.ip,
        user_agent: row.userAgent,
        created_at: row.at,
      },
    });
  }

  /** The session and its account in one indexed read (ADR-06), or null for an unknown ID. */
  async find(id: string): Promise<StoredSession | null> {
    const row = await this.prisma.session.findUnique({
      where: { id },
      select: {
        user_id: true,
        last_seen_at: true,
        revoked_at: true,
        user: { select: { full_name: true, status: true, role: true } },
      },
    });
    if (!row) return null;
    return {
      userId: row.user_id,
      lastSeenAt: row.last_seen_at,
      revokedAt: row.revoked_at,
      user: { fullName: row.user.full_name, status: row.user.status, role: row.user.role },
    };
  }

  async touch(id: string, at: Date): Promise<void> {
    await this.prisma.session.update({ where: { id }, data: { last_seen_at: at } });
  }

  /** Ends the session at once (logout); a session already revoked keeps its first time. */
  async revoke(id: string, at: Date): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id, revoked_at: null },
      data: { revoked_at: at },
    });
  }

  /**
   * Ends every open session of one user at once (API-04: deactivation, role change, password reset).
   * Runs in the caller's transaction, so the account change and the revocation commit together.
   * Returns how many sessions were open.
   */
  async revokeAllForUser(
    userId: string,
    at: Date,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<number> {
    const { count } = await tx.session.updateMany({
      where: { user_id: userId, revoked_at: null },
      data: { revoked_at: at },
    });
    return count;
  }
}
