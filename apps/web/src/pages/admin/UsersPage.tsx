// UI-08 Administration, Users tab (UC-09; FR-05, BR-13, BR-15). The admin creates, edits,
// deactivates and reactivates accounts and sets their role (three roles only, no drivers).
// Accounts are never deleted. Deactivating or changing a role ends that user's session.
import type { CreateUserRequest, Role, UpdateUserRequest, User } from '@venzini/contracts';
import { Pencil, UserPlus, UserRoundCheck, UserRoundX, Users } from 'lucide-react';
import { useState } from 'react';
import { useCreateUser, useMe, useUpdateUser, useUsers } from '@/api/hooks';
import { loadState } from '@/api/load-state';
import { ContentArea } from '@/app/Shell';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { SelectField, TextField } from '@/components/ui/field';
import { Panel } from '@/components/ui/panel';
import { LoadFailed, Skeleton } from '@/components/ui/states';
import { Table, TABLE_ROW, type Column } from '@/components/ui/table';
import {
  AdminTabs,
  formErrors,
  RecordDialog,
  RecordStatusChip,
  ResultNote,
  type Result,
} from '@/features/admin/parts';
import { formatDay, ROLE_LABEL } from '@/lib/format';
import { isoToTunis } from '@/lib/time';
import { cn } from '@/lib/utils';

const USER_FIELDS = ['full_name', 'login', 'role', 'password'];
const ROLES: Role[] = ['manager', 'dispatcher', 'admin'];

const COLUMNS: readonly Column[] = [
  ['Name', 'w-[230px]'],
  ['Login', 'w-[150px]'],
  ['Role', 'w-[190px]'],
  ['Status', 'w-[110px]'],
  ['Created', 'w-[130px]'],
  [''],
];

type Action =
  { kind: 'create' } | { kind: 'edit'; user: User } | { kind: 'deactivate'; user: User };

export function UsersPage() {
  const users = useUsers();
  const { data: me } = useMe();
  const update = useUpdateUser();
  const [action, setAction] = useState<Action | null>(null);
  const [result, setResult] = useState<Result>(null);

  const open = (a: Action) => {
    setResult(null);
    setAction(a);
  };
  const done = (text: string) => {
    setAction(null);
    setResult({ tone: 'status', text });
  };

  const reactivate = (user: User) => {
    setResult(null);
    update.mutate(
      { id: user.id, body: { status: 'active' } },
      {
        onSuccess: () =>
          setResult({ tone: 'status', text: `${user.full_name} is active again and can log in.` }),
        onError: (e) => setResult({ tone: 'alert', text: e.message }),
      },
    );
  };

  return (
    <ContentArea>
      <div className="flex min-h-full flex-col gap-[var(--vz-gap)]">
        <div>
          <AdminTabs />
        </div>

        <ResultNote result={result} />

        {users.isPending ? (
          <Skeleton className="h-[320px] rounded-panel" />
        ) : loadState([users]) === 'failed' ? (
          <LoadFailed icon={Users} title="The users could not be loaded" queries={[users]} />
        ) : (
          <Panel className="p-2 animate-in fade-in-0 duration-200" role="region" aria-label="Users">
            <div className="flex items-center justify-between gap-4 px-4 pb-2 pt-3">
              <p className="text-body text-muted">
                Accounts are never deleted, only deactivated, so past decisions keep their author.
              </p>
              <Button onClick={() => open({ kind: 'create' })}>
                <UserPlus aria-hidden /> New user
              </Button>
            </div>
            <Table columns={COLUMNS}>
              {users.data?.items.map((u) => (
                <UserRow
                  key={u.id}
                  user={u}
                  isMe={u.id === me?.user.id}
                  busy={update.isPending && update.variables?.id === u.id}
                  onEdit={() => open({ kind: 'edit', user: u })}
                  onDeactivate={() => open({ kind: 'deactivate', user: u })}
                  onReactivate={() => reactivate(u)}
                />
              ))}
            </Table>
          </Panel>
        )}
      </div>

      {action?.kind === 'deactivate' ? (
        <DeactivateDialog user={action.user} onClose={() => setAction(null)} onDone={done} />
      ) : action ? (
        <UserDialog
          user={action.kind === 'edit' ? action.user : null}
          onClose={() => setAction(null)}
          onDone={done}
        />
      ) : null}
    </ContentArea>
  );
}

function UserRow({
  user: u,
  isMe,
  busy,
  onEdit,
  onDeactivate,
  onReactivate,
}: {
  user: User;
  isMe: boolean;
  busy: boolean;
  onEdit: () => void;
  onDeactivate: () => void;
  onReactivate: () => void;
}) {
  const cell = 'px-3 py-3 align-middle text-body text-ink';
  return (
    <tr className={TABLE_ROW}>
      <td className={cn(cell, 'pl-4 font-medium')}>
        <span className="truncate">{u.full_name}</span>
        {isMe ? <span className="ml-2 text-caption font-normal text-muted">(you)</span> : null}
      </td>
      <td className={cn(cell, 'truncate')}>{u.login}</td>
      <td className={cell}>{ROLE_LABEL[u.role]}</td>
      <td className={cell}>
        <RecordStatusChip status={u.status} />
      </td>
      <td className={cn(cell, 'tabular-nums text-muted')}>
        {formatDay(isoToTunis(u.created_at).day)}
      </td>
      <td className={cn(cell, 'pr-4')}>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={onEdit} aria-label={`Edit ${u.full_name}`}>
            <Pencil aria-hidden /> Edit
          </Button>
          {u.status === 'active' ? (
            <Button
              variant="quiet"
              size="sm"
              onClick={onDeactivate}
              aria-label={`Deactivate ${u.full_name}`}
            >
              <UserRoundX aria-hidden /> Deactivate
            </Button>
          ) : (
            <Button
              variant="quiet"
              size="sm"
              disabled={busy}
              onClick={onReactivate}
              aria-label={`Reactivate ${u.full_name}`}
            >
              <UserRoundCheck aria-hidden /> Reactivate
            </Button>
          )}
        </div>
      </td>
    </tr>
  );
}

/** Only what changed is sent (PATCH accepts any subset, API-04). */
const userChanges = (user: User, typed: CreateUserRequest): UpdateUserRequest => ({
  ...(typed.full_name !== user.full_name ? { full_name: typed.full_name } : {}),
  ...(typed.role !== user.role ? { role: typed.role } : {}),
  ...(typed.password ? { password: typed.password } : {}),
});

function UserDialog({
  user,
  onClose,
  onDone,
}: {
  user: User | null;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const create = useCreateUser();
  const update = useUpdateUser();
  const mutation = user ? update : create;
  const [typed, setTyped] = useState<CreateUserRequest>({
    full_name: '',
    login: '',
    role: 'dispatcher',
    ...user,
    password: '',
  });
  const set = (change: Partial<CreateUserRequest>) => setTyped((t) => ({ ...t, ...change }));
  const { fields, form } = formErrors(mutation.error, USER_FIELDS);

  const submit = () => {
    if (!user) {
      const { full_name, login, password, role } = typed;
      create.mutate(
        { full_name, login, password, role },
        { onSuccess: (u) => onDone(`${u.full_name} can now log in as ${u.login}.`) },
      );
      return;
    }
    const body = userChanges(user, typed);
    if (Object.keys(body).length === 0) return onClose();
    update.mutate(
      { id: user.id, body },
      { onSuccess: (u) => onDone(`Changes to ${u.full_name} saved.`) },
    );
  };

  return (
    <RecordDialog
      title={user ? `Edit ${user.full_name}` : 'New user'}
      submit={user ? 'Save changes' : 'Create user'}
      pending={mutation.isPending}
      error={form}
      className="w-[520px]"
      formClassName="gap-5"
      onClose={onClose}
      onSubmit={submit}
    >
      <TextField
        label="Full name"
        name="full_name"
        value={typed.full_name}
        maxLength={80}
        autoComplete="off"
        onChange={(e) => set({ full_name: e.target.value })}
        error={fields['full_name']}
      />
      <TextField
        label="Login"
        name="login"
        value={typed.login}
        maxLength={40}
        autoComplete="off"
        disabled={!!user}
        onChange={(e) => set({ login: e.target.value })}
        error={fields['login']}
      />
      <div>
        <SelectField
          label="Role"
          name="role"
          value={typed.role}
          onChange={(e) => set({ role: e.target.value as Role })}
          error={fields['role']}
        >
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </SelectField>
        {user && typed.role !== user.role ? (
          <p className="mt-1.5 text-caption text-muted">
            Changing the role ends this user's current session.
          </p>
        ) : null}
      </div>
      <div>
        <TextField
          label={user ? 'New password (optional)' : 'Initial password'}
          name="password"
          type="password"
          value={typed.password}
          autoComplete="new-password"
          onChange={(e) => set({ password: e.target.value })}
          error={fields['password']}
        />
        {!fields['password'] ? (
          <p className="mt-1.5 text-caption text-muted">
            At least 10 characters.
            {typed.password && user ? " A new password ends this user's current session." : ''}
          </p>
        ) : null}
      </div>
    </RecordDialog>
  );
}

function DeactivateDialog({
  user,
  onClose,
  onDone,
}: {
  user: User;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const update = useUpdateUser();
  return (
    <ConfirmDialog
      title={`Deactivate ${user.full_name}?`}
      confirm="Deactivate"
      icon={UserRoundX}
      pending={update.isPending}
      error={update.error?.message}
      onClose={onClose}
      onConfirm={() =>
        update.mutate(
          { id: user.id, body: { status: 'inactive' } },
          { onSuccess: () => onDone(`${user.full_name} is deactivated and can no longer log in.`) },
        )
      }
    >
      {user.full_name} can no longer log in, and any open session ends now. The account is kept, so
      past decisions still show who made them. You can reactivate it later.
    </ConfirmDialog>
  );
}
