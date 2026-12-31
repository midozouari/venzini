import { Injectable } from '@nestjs/common';
import {
  type CreateUserRequest,
  type Role,
  type UpdateUserRequest,
  User,
  UserList,
} from '@venzini/contracts';
import { z } from 'zod';
import { PasswordHasher } from '../auth/password-hasher';
import { SessionRepository } from '../auth/session.repository';
import { Clock } from '../core/clock/clock';
import { VenziniError } from '../core/errors/venzini-error';
import { isDuplicate } from '../core/prisma/prisma.service';
import { type SecurityEvent, SecurityLog } from '../core/security/security-log';
import type { SessionUser } from '../core/security/session-user';
import type { Prisma } from '../generated/prisma/client';
import { AdminChangeLog, type UserValues } from './admin-change-log';
import { type UserChanges, UserRepository, type UserRow } from './user.repository';

/** An ID that cannot be a user is "not found", never a database error (TBL-01 IDs are UUIDs). */
const UserId = z.guid();

/** What a PATCH really changed, compared with the stored account. */
interface Diff {
  before: UserValues;
  after: UserValues;
  changes: UserChanges;
}

/** The result of an update inside its transaction, logged only after the commit. */
interface Updated {
  row: UserRow;
  diff: Diff;
  revokedSessions: number;
}

function toUser(row: UserRow): User {
  return User.parse({ ...row, created_at: row.created_at.toISOString() });
}

/** The fields that differ from the stored account; a password always counts as a change (a reset). */
export function diffOf(current: UserRow, body: UpdateUserRequest, passwordHash?: string): Diff {
  const diff: Diff = { before: {}, after: {}, changes: {} };
  for (const key of ['full_name', 'role', 'status'] as const) {
    const value = body[key];
    if (value === undefined || value === current[key]) continue;
    Object.assign(diff.before, { [key]: current[key] });
    Object.assign(diff.after, { [key]: value });
    Object.assign(diff.changes, { [key]: value });
  }
  if (passwordHash !== undefined) {
    diff.after.password_changed = true;
    diff.changes.password_hash = passwordHash;
  }
  return diff;
}

/** True when the change takes an active admin away: deactivated, or given another role. */
function removesActiveAdmin(current: UserRow, changes: UserChanges): boolean {
  if (current.role !== 'admin' || current.status !== 'active') return false;
  return changes.status === 'inactive' || (changes.role !== undefined && changes.role !== 'admin');
}

/**
 * Deactivation and a role change revoke the user's sessions (SDD 6.1.2, API-04); so does a password reset
 * (security addition, docs/sdd-deviations.md: OWASP, sessions end when the password changes).
 */
function revokesSessions(changes: UserChanges): boolean {
  return (
    changes.status === 'inactive' ||
    changes.role !== undefined ||
    changes.password_hash !== undefined
  );
}

/**
 * UserService (MOD-ADMIN, SDD 5.2, FR-05, SM-04): admins list, create and edit accounts. Accounts are
 * never deleted, only deactivated (BR-13). Every change is written to OBS-L4 with before and after values
 * (never the password); role changes, (de)activations and password resets also go to OBS-L3.
 */
@Injectable()
export class UserService {
  constructor(
    private readonly users: UserRepository,
    private readonly sessions: SessionRepository,
    private readonly hasher: PasswordHasher,
    private readonly clock: Clock,
    private readonly changes: AdminChangeLog,
    private readonly security: SecurityLog,
  ) {}

  /** SDD 5.6.1 Lists: one page by full name, with the total. */
  async list(page: number, pageSize: number): Promise<UserList> {
    const { items, total } = await this.users.list(page, pageSize);
    return UserList.parse({ items: items.map(toUser), page, page_size: pageSize, total });
  }

  /** A new active account; its login must be unique whatever its case (ERR-VAL-03). */
  async create(actor: SessionUser, body: CreateUserRequest): Promise<User> {
    const passwordHash = await this.hasher.hash(body.password);
    let row: UserRow;
    try {
      row = await this.users.create({
        full_name: body.full_name,
        login: body.login,
        password_hash: passwordHash,
        role: body.role,
      });
    } catch (error) {
      if (isDuplicate(error))
        throw new VenziniError('ERR-VAL-03', { item: 'login' }, { field: 'login' });
      throw error;
    }
    this.changes.write('user.created', {
      actor_id: actor.id,
      actor_role: actor.role,
      user_id: row.id,
      before: null,
      after: { full_name: row.full_name, login: row.login, role: row.role, status: row.status },
    });
    return toUser(row);
  }

  /**
   * Edits an account (any subset of full name, role, status, password). Refused with ERR-VAL-07 when an
   * admin deactivates themselves or when no active admin would remain (SRS 12, FR-05). The rules are
   * checked and the change written under the account-change lock, in one transaction with the session
   * revocation.
   */
  async update(actor: SessionUser, id: string, body: UpdateUserRequest): Promise<User> {
    if (!UserId.safeParse(id).success) throw new VenziniError('ERR-API-01');
    // Hashing is slow on purpose (Argon2id), so it is done before the lock is taken.
    const passwordHash =
      body.password === undefined ? undefined : await this.hasher.hash(body.password);
    const result = await this.users.inChangeTransaction((tx) =>
      this.applyUpdate(actor, id, body, passwordHash, tx),
    );
    if (Object.keys(result.diff.changes).length > 0) this.logUpdate(actor, result);
    return toUser(result.row);
  }

  private async applyUpdate(
    actor: SessionUser,
    id: string,
    body: UpdateUserRequest,
    passwordHash: string | undefined,
    tx: Prisma.TransactionClient,
  ): Promise<Updated> {
    const current = await this.users.find(id, tx);
    if (!current) throw new VenziniError('ERR-API-01');
    const diff = diffOf(current, body, passwordHash);
    if (Object.keys(diff.changes).length === 0) return { row: current, diff, revokedSessions: 0 };
    if (current.id === actor.id && diff.changes.status === 'inactive') {
      throw new VenziniError('ERR-VAL-07', {}, { field: 'status' });
    }
    if (
      removesActiveAdmin(current, diff.changes) &&
      (await this.users.countOtherActiveAdmins(current.id, tx)) === 0
    ) {
      // SRS 12: at least one active admin always remains (wording gap: docs/sdd-deviations.md).
      throw new VenziniError('ERR-VAL-07', {}, { field: diff.changes.status ? 'status' : 'role' });
    }
    const row = await this.users.update(id, diff.changes, tx);
    const revokedSessions = revokesSessions(diff.changes)
      ? await this.sessions.revokeAllForUser(id, this.clock.now(), tx)
      : 0;
    return { row, diff, revokedSessions };
  }

  private logUpdate(actor: SessionUser, { row, diff, revokedSessions }: Updated): void {
    this.changes.write('user.updated', {
      actor_id: actor.id,
      actor_role: actor.role,
      user_id: row.id,
      before: diff.before,
      after: diff.after,
    });
    const base = {
      user_id: actor.id,
      role: actor.role,
      target_user_id: row.id,
      revoked_sessions: revokedSessions,
    };
    const { role, status, password_hash } = diff.changes;
    if (role !== undefined) {
      this.security.write('info', 'user.role_changed', {
        ...base,
        from_role: diff.before.role as Role,
        to_role: role,
      });
    }
    if (status !== undefined) this.security.write('info', statusEvent(status), base);
    if (password_hash !== undefined) this.security.write('info', 'user.password_reset', base);
  }
}

function statusEvent(status: User['status']): SecurityEvent {
  return status === 'inactive' ? 'user.deactivated' : 'user.reactivated';
}
