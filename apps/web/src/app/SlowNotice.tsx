// Says that an answer is still on its way, on every page: a waiting page never looks stuck (P8-T2).
import { useIsFetching, useIsMutating } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BottomNotice } from '@/components/ui/bottom-notice';

const SLOW_MS = 5_000;

export function SlowNotice() {
  const waiting = useIsFetching() + useIsMutating() > 0;
  return waiting ? <AfterAWhile /> : null;
}

function AfterAWhile() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!slow) return null;
  return (
    <BottomNotice>
      <Loader2 aria-hidden className="size-4 animate-spin" />
      Still waiting for an answer from Venzini…
    </BottomNotice>
  );
}
