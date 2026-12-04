// P3-T6 UserService and the OBS-L4 filter, without a database (FR-05, SRS 12, SDD 6.3):
// - equivalence partitioning: what counts as a change (diffOf), the allowed OBS-L4 values (safeValues);
// - decision table: which change revokes sessions and which is refused (self, last admin, unknown ID).
import type { UpdateUserRequest } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import type { PasswordHasher } from '../auth/password-hasher';
import type { SessionRepository } from '../auth/session.repository';
import { FixedClock } from '../testing/fixed-clock';
import { RecordingSecurityLog } from '../testing/recording-security-log';
import { type AdminChange, AdminChangeLog, safeValues } from './admin-change-log';
import type { UserChanges, UserRepository, UserRow } from './user.repository';
import { diffOf, UserService } from './user.service';

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const TARGET_ID = '22222222-2222-4222-8222-222222222222';

const row = (over: Partial<UserRow> = {}): UserRow => ({
  id: TARGET_ID,
  full_name: 'Karim B.',
  login: 'karim.b',
  role: 'dispatcher',
  status: 'active',
  created_at: new Date('2026-09-01T08:05:00Z'),
  ...over,
});

const actor = { id: ADMIN_ID, fullName: 'Nadia A.', role: 'admin' as const, sessionId: 'sid' };

class RecordingChangeLog extends AdminChangeLog {
  readonly lines: { event: string; change: AdminChange }[] = [];
  constructor() {
    super({ setContext: () => undefined } as never);
  }
  override write(event: 'user.created' | 'user.updated', change: AdminChange): void {
    this.lines.push({ event, change });
  }
}

/** A service over one stored account and a given number of other active admins. */
function setup(stored: UserRow | null, otherAdmins = 1) {
  const updates: UserChanges[] = [];
  const revoked: string[] = [];
  const repo = {
    inChangeTransaction: (work: (tx: never) => Promise<unknown>) => work({} as never),
    find: async () => stored,
    countOtherActiveAdmins: async () => otherAdmins,
    update: async (_id: string, changes: UserChanges) => {
      updates.push(changes);
      return { ...stored!, ...changes };
    },
  } as unknown as UserRepository;
  const sessions = {
    revokeAllForUser: async (id: string) => {
      revoked.push(id);
      return 2;
    },
  } as unknown as SessionRepository;
  const hasher = { hash: async () => '$argon2id$hash' } as unknown as PasswordHasher;
  const changes = new RecordingChangeLog();
  const security = new RecordingSecurityLog();
  const service = new UserService(
    repo,
    sessions,
    hasher,
    new FixedClock('2026-11-02T07:00:00Z'),
    changes,
    security,
  );
  const update = (body: UpdateUserRequest, id = TARGET_ID) => service.update(actor, id, body);
  return { update, updates, revoked, changes, security };
}

describe('Equivalence partitioning: diffOf', () => {
  it('keeps only the fields that differ', () => {
    expect(diffOf(row(), { full_name: 'Karim B.', role: 'manager' })).toEqual({
      before: { role: 'dispatcher' },
      after: { role: 'manager' },
      changes: { role: 'manager' },
    });
  });

  it('a password is always a change, shown only as password_changed', () => {
    const diff = diffOf(row(), { password: 'any-new-password' }, '$argon2id$x');
    expect(diff.after).toEqual({ password_changed: true });
    expect(diff.before).toEqual({});
    expect(diff.changes).toEqual({ password_hash: '$argon2id$x' });
  });
});

describe('Equivalence partitioning: safeValues (OBS-L4)', () => {
  it('drops anything that is not an allowed account value', () => {
    const values = { role: 'admin', password: 'x', password_hash: 'y' } as never;
    expect(safeValues(values)).toEqual({ role: 'admin' });
    expect(safeValues(null)).toBeNull();
  });
});

describe('Decision table: UserService.update', () => {
  it('a malformed or unknown ID → ERR-API-01', async () => {
    await expect(setup(row()).update({ full_name: 'X' }, 'nope')).rejects.toMatchObject({
      code: 'ERR-API-01',
    });
    await expect(setup(null).update({ full_name: 'X' })).rejects.toMatchObject({
      code: 'ERR-API-01',
    });
  });

  it('self-deactivation → ERR-VAL-07 on status, even with other admins', async () => {
    const s = setup(row({ id: ADMIN_ID, role: 'admin' }), 3);
    await expect(s.update({ status: 'inactive' }, ADMIN_ID)).rejects.toMatchObject({
      code: 'ERR-VAL-07',
      field: 'status',
    });
    expect(s.updates).toEqual([]);
  });

  it.each([
    { body: { role: 'manager' as const }, field: 'role' },
    { body: { status: 'inactive' as const }, field: 'status' },
  ])('the last active admin: $field change → ERR-VAL-07', async ({ body, field }) => {
    const s = setup(row({ role: 'admin' }), 0);
    await expect(s.update(body)).rejects.toMatchObject({ code: 'ERR-VAL-07', field });
  });

  it('an inactive admin may be demoted even with no other admin (no active admin is lost)', async () => {
    const s = setup(row({ role: 'admin', status: 'inactive' }), 0);
    await s.update({ role: 'manager' });
    expect(s.updates).toEqual([{ role: 'manager' }]);
  });

  it.each([
    { body: { status: 'inactive' as const }, revokes: true },
    { body: { role: 'manager' as const }, revokes: true },
    { body: { password: 'reset-account-password' }, revokes: true },
    { body: { full_name: 'New Name' }, revokes: false },
  ])('$body → sessions revoked: $revokes', async ({ body, revokes }) => {
    const s = setup(row());
    await s.update(body);
    expect(s.revoked).toEqual(revokes ? [TARGET_ID] : []);
  });

  it('reactivation revokes nothing and logs user.reactivated', async () => {
    const s = setup(row({ status: 'inactive' }));
    await s.update({ status: 'active' });
    expect(s.revoked).toEqual([]);
    expect(s.security.names).toEqual(['user.reactivated']);
  });

  it('no change: no write, no log line', async () => {
    const s = setup(row());
    await s.update({ full_name: 'Karim B.', status: 'active' });
    expect(s.updates).toEqual([]);
    expect(s.changes.lines).toEqual([]);
    expect(s.security.events).toEqual([]);
  });

  it('logs the revoked count on the security events, never the hash', async () => {
    const s = setup(row());
    await s.update({ password: 'reset-account-password' });
    expect(s.security.events).toEqual([
      {
        level: 'info',
        event: 'user.password_reset',
        fields: {
          user_id: ADMIN_ID,
          role: 'admin',
          target_user_id: TARGET_ID,
          revoked_sessions: 2,
        },
      },
    ]);
    expect(JSON.stringify(s.changes.lines)).not.toContain('argon2');
  });
});
