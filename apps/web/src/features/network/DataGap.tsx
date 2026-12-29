import type { Network } from '@venzini/contracts';
import { MapPinOff } from 'lucide-react';
import { lowerFirst } from '@/lib/format';
import { cn } from '@/lib/utils';

/** What is missing for a station, in words (FR-46): the whole station, or one of its fuels. */
export function DataGap({
  network,
  stationId,
  className,
  iconClassName,
}: {
  network: Network;
  stationId: string;
  className?: string;
  iconClassName?: string;
}) {
  const gap = network.data_unavailable.find((d) => d.station_id === stationId);
  if (!gap) return null;
  return (
    <p className={cn('flex text-ink', className)}>
      <MapPinOff aria-hidden className={cn('mt-0.5 shrink-0', iconClassName)} />
      Data unavailable for {stationId}: {lowerFirst(gap.reason)}.
    </p>
  );
}
