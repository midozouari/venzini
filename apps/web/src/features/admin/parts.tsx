// Shared parts of UI-08 Administration: the tabs, the status chip, the confirmation of a
// (de)activation and the mapping of API errors to form fields.
import type { User } from '@venzini/contracts';
import { CircleCheck, TriangleAlert } from 'lucide-react';
import { ApiError } from '@/api/client';
import { useMe } from '@/api/hooks';
import { Callout } from '@/components/ui/callout';
import { RouteTabs, type TabItem } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

/** Users (admin) and Stations (admin and manager, D-15). */
export function AdminTabs() {
  const { data: me } = useMe();
  const items: TabItem[] = [];
  if (me?.can.manage_users) items.push({ label: 'Users', to: '/admin/users' });
  if (me?.can.manage_stations) items.push({ label: 'Stations', to: '/admin/stations' });
  return <RouteTabs label="Administration views" items={items} />;
}

/** Active or inactive; navy and neutral only. */
export function RecordStatusChip({ status }: { status: User['status'] }) {
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center rounded-full px-2.5 text-caption font-semibold',
        status === 'active'
          ? 'bg-navy-tint-strong text-ink'
          : 'border border-dashed border-line-strong/70 text-muted',
      )}
    >
      {status === 'active' ? 'Active' : 'Inactive'}
    </span>
  );
}

export type Result = { tone: 'status' | 'alert'; text: string } | null;

/** The confirmation message after a change (UI-08 system responses). */
export function ResultNote({ result }: { result: Result }) {
  if (!result) return null;
  return (
    <Callout
      icon={result.tone === 'status' ? CircleCheck : TriangleAlert}
      role={result.tone}
      className="animate-in fade-in-0 duration-200"
    >
      {result.text}
    </Callout>
  );
}

/**
 * Errors of a form: the field the API named, or the whole form. `shown` lists the fields that this form
 * has; an error of any other field is shown under the form, never hidden.
 */
export function formErrors(
  error: unknown,
  shown: readonly string[],
): { fields: Record<string, string>; form?: string } {
  if (!error) return { fields: {} };
  if (error instanceof ApiError && error.field && shown.includes(error.field))
    return { fields: { [error.field]: error.message } };
  return { fields: {}, form: error instanceof Error ? error.message : String(error) };
}

export function FormError({ message }: { message?: string }) {
  return message ? (
    <p role="alert" className="mt-4 text-caption font-medium text-risk-high">
      {message}
    </p>
  ) : null;
}

// Deactivation asks first: it ends sessions or hides a station from the map (SDD 5.12.6).
export { ConfirmDialog } from '@/components/ui/confirm-dialog';
