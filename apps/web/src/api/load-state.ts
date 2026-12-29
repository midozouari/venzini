// What a page can show: 'failed' only when something it needs never arrived. When loading again fails, the
// page keeps what it shows and OutdatedNotice says so.
interface Needed {
  data: unknown;
  error: Error | null;
  isPending: boolean;
}

export function loadState(needed: readonly Needed[]): 'loading' | 'failed' | 'ready' {
  if (needed.some((q) => q.error && !q.data)) return 'failed';
  return needed.some((q) => q.isPending) ? 'loading' : 'ready';
}
