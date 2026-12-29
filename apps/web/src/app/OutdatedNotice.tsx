// A page keeps what it shows when loading it again fails, and says that it may be out of date (P8-T2). A page
// that has nothing to show yet has its own error panel (LoadFailed).
import { useQueryClient, type Query } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { BottomNotice } from '@/components/ui/bottom-notice';
import { Button } from '@/components/ui/button';

const outdated = (q: Query) =>
  q.getObserversCount() > 0 &&
  q.state.status === 'error' &&
  q.state.data !== undefined &&
  q.state.fetchStatus === 'idle';

export function OutdatedNotice() {
  const qc = useQueryClient();
  const cache = qc.getQueryCache();
  const message = useSyncExternalStore(
    (changed) => cache.subscribe(changed),
    () => cache.findAll({ predicate: outdated })[0]?.state.error?.message,
  );
  if (!message) return null;
  return (
    <BottomNotice>
      <span>This page may be out of date. {message}</span>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => void qc.refetchQueries({ predicate: outdated })}
      >
        <RefreshCw aria-hidden /> Try again
      </Button>
    </BottomNotice>
  );
}
