// What stands on both maps, over their lower left corner: the legend, the zoom and the note about missing tiles.
// Kept apart from NetworkMap, so that a page shows them before the map library is there.
import { formatMessage } from '@venzini/contracts';
import type { Map as LeafletMap } from 'leaflet';
import {
  Check,
  CircleAlert,
  CircleQuestionMark,
  MapPinOff,
  Minus,
  Plus,
  TriangleAlert,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const ICON = {
  high: TriangleAlert,
  medium: CircleAlert,
  low: Check,
  nodata: CircleQuestionMark,
} as const;

export function LegendMarker({ level, label }: { level: keyof typeof ICON; label: string }) {
  const Icon = ICON[level];
  return (
    <LegendEntry label={label}>
      <span className={`vz-legend-dot vz-marker--${level}`}>
        <Icon aria-hidden className="size-3" />
      </span>
    </LegendEntry>
  );
}

export function LegendEntry({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="flex items-center gap-2">
      {children}
      {label}
    </span>
  );
}

export function ZoomButtons({ map, className }: { map: LeafletMap | null; className: string }) {
  return (
    <span className={cn('ml-1 flex gap-1 border-l border-line', className)}>
      <Button
        variant="ghost"
        size="icon"
        className="size-8"
        aria-label="Zoom in"
        onClick={() => map?.zoomIn()}
      >
        <Plus />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="size-8"
        aria-label="Zoom out"
        onClick={() => map?.zoomOut()}
      >
        <Minus />
      </Button>
    </span>
  );
}

/** ERR-SYS-03: the stations and routes are still shown, on a plain background. */
export function TilesFailedNote({ className }: { className?: string }) {
  return (
    <div
      role="status"
      className={cn(
        'flex items-center gap-2 rounded-control border border-line bg-panel px-4 py-2.5 text-caption text-ink shadow-panel',
        className,
      )}
    >
      <MapPinOff aria-hidden className="size-4" />
      {formatMessage('ERR-SYS-03')}
    </div>
  );
}
