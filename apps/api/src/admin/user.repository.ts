import { Injectable } from '@nestjs/common';
import type { Role, User } from '@venzini/contracts';
import { PrismaService } from '../core/prisma/prisma.service';
import { Prisma } from '../generated/prisma/client';

/** An account as API-04 shows it: never the password hash, which is not even read. */
export interface UserRow {
  id: string;
  full_name: string;
  login: string;
  role: Role;
  status: User['status'];
  created_at: Date;
}

export interface NewUserRow {
  full_name: string;
  login: string;
  password_hash: string;
  role: Role;
}

export interface UserChanges {
  full_name?: string;
  role?: Role;
  status?: User['status'];
  password_hash?: string;
}

const PUBLIC_FIELDS = {
  id: true,
  full_name: true,
  login: true,
  role: true,
  status: true,
  created_at: true,
} as const;

/**
 * Key of the transaction-level advisory lock that serialises account changes (SDD 6.1.3: raw SQL only
 * for advisory locks, with bound parameters). Two admins changing each other at the same moment can then
 * never both pass the "one active admin remains" check (SRS 12).
 */
const USER_CHANGE_LOCK = 4_604_001;

/** True when the error is the unique index on lower(login) (TBL-01): a duplicate login, any case. */
export function isDuplicateLogin(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/** TBL-01 app_user (owner ADMIN for writes, SDD 5.2). */
@Injectable()
export class UserRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** One page, by full name then ID (a stable order), and the total count. */
  async list(page: number, pageSize: number): Promise<{ items: UserRow[]; total: number }> {
    const [items, total] = await this.prisma.$transaction([
      this.prisma.appUser.findMany({
        select: PUBLIC_FIELDS,
        orderBy: [{ full_name: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.appUser.count(),
    ]);
    return { items, total };
  }

  /** Throws a Prisma P2002 error for a duplicate login (see isDuplicateLogin). */
  async create(row: NewUserRow, tx: Prisma.TransactionClient = this.prisma): Promise<UserRow> {
    return tx.appUser.create({ data: row, select: PUBLIC_FIELDS });
  }

  /**
   * Runs `work` in one transaction that first takes the account-change lock, so the reads inside it see
   * every change committed before and none made at the same time.
   */
  async inChangeTransaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${USER_CHANGE_LOCK}::bigint)`;
      return work(tx);
    });
  }

  async find(id: string, tx: Prisma.TransactionClient): Promise<UserRow | null> {
    return tx.appUser.findUnique({ where: { id }, select: PUBLIC_FIELDS });
  }

  /** Is there an administrator who can log in? Without one, first-admin.ts can make the first. */
  async hasActiveAdmin(tx: Prisma.TransactionClient = this.prisma): Promise<boolean> {
    return (await tx.appUser.count({ where: { role: 'admin', status: 'active' } })) > 0;
  }

  /** Active admins other than the given account. */
  async countOtherActiveAdmins(id: string, tx: Prisma.TransactionClient): Promise<number> {
    return tx.appUser.count({ where: { role: 'admin', status: 'active', id: { not: id } } });
  }

  async update(id: string, changes: UserChanges, tx: Prisma.TransactionClient): Promise<UserRow> {
    return tx.appUser.update({ where: { id }, data: changes, select: PUBLIC_FIELDS });
  }
}
