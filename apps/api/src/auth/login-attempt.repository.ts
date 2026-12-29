import { Injectable } from '@nestjs/common';
import type { UserRole, UserStatus } from '../generated/prisma/enums';
import { PrismaService } from '../core/prisma/prisma.service';
import type { Attempt } from './lockout.policy';

/** The account fields the credential check needs (TBL-01 app_user). */
export interface LoginAccount {
  id: string;
  fullName: string;
  role: UserRole;
  status: UserStatus;
  passwordHash: string;
  lockedUntil: Date | null;
}

/** Logins are unique ignoring case (TBL-01: unique index on lower(login)). */
function sameLogin(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/**
 * Prisma's case-insensitive `equals` is an ILIKE: without this, `_` and `%` match other logins, and a `\` at the end is
 * an error of PostgreSQL (found by ZAP, P8-T6).
 */
const literally = (login: string) => login.replace(/[\\%_]/g, '\\$&');

/**
 * Reads and writes of the credential check: app_user by login and login_attempt (TBL-03, append-only).
 * The case-insensitive match is also re-checked exactly, so `_` or `%` in a login never acts as a
 * wildcard.
 */
@Injectable()
export class LoginAttemptRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findAccount(login: string): Promise<LoginAccount | null> {
    const users = await this.prisma.appUser.findMany({
      where: { login: { equals: literally(login), mode: 'insensitive' } },
      select: {
        id: true,
        full_name: true,
        login: true,
        role: true,
        status: true,
        password_hash: true,
        locked_until: true,
      },
    });
    const user = users.find((u) => sameLogin(u.login, login));
    if (!user) return null;
    return {
      id: user.id,
      fullName: user.full_name,
      role: user.role,
      status: user.status,
      passwordHash: user.password_hash,
      lockedUntil: user.locked_until,
    };
  }

  /** The attempts on this login (any case) since `since`, oldest first. */
  async recentAttempts(login: string, since: Date): Promise<Attempt[]> {
    const rows = await this.prisma.loginAttempt.findMany({
      where: { login: { equals: literally(login), mode: 'insensitive' }, at: { gte: since } },
      select: { login: true, at: true, success: true },
      orderBy: { at: 'asc' },
    });
    return rows
      .filter((r) => sameLogin(r.login, login))
      .map(({ at, success }) => ({ at, success }));
  }

  async record(attempt: {
    login: string;
    userId: string | null;
    success: boolean;
    ip: string | null;
    at: Date;
  }): Promise<void> {
    await this.prisma.loginAttempt.create({
      data: {
        login: attempt.login,
        user_id: attempt.userId,
        success: attempt.success,
        ip: attempt.ip,
        at: attempt.at,
      },
    });
  }

  /** Stores the lock on the account (SDD 5.8: AuthService sets app_user.locked_until). */
  async lockAccount(userId: string, until: Date): Promise<void> {
    await this.prisma.appUser.update({ where: { id: userId }, data: { locked_until: until } });
  }
}
