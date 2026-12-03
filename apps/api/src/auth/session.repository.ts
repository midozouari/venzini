import { Injectable } from '@nestjs/common';
import { PrismaService } from '../core/prisma/prisma.service';

/** A new row of TBL-02 session. */
export interface NewSessionRow {
  id: string;
  userId: string;
  at: Date;
  ip: string | null;
  userAgent: string | null;
}

/** Writes of TBL-02 session (owner AUTH). Reads, last_seen_at and revocation follow in P3-T4. */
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
}
