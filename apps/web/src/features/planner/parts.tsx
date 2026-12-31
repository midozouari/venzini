// Small pieces shared by the planner (UI-05) and approvals (UI-06).
import { fillTemplate, RISK_ORDER, type PlanView, type Route, type Stop } from '@venzini/contracts';
import { CircleHelp, CircleSlash } from 'lucide-react';
import { useFuelName } from '@/api/hooks';
import { RiskBadge } from '@/components/ui/risk-badge';
import { formatDay, formatLitres } from '@/lib/format';
import { cn } from '@/lib/utils';
import { routeClass } from './route-color';

/** The route's line color, as a short bar; dashed for a second trip (FR-53). */
export function RouteSwatch({ route, className }: { route: Route; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-block h-1.5 w-6 shrink-0 rounded-full',
        routeClass(route),
        route.trip_no === 2
          ? 'bg-[repeating-linear-gradient(90deg,var(--vz-route)_0_6px,transparent_6px_9px)]'
          : 'vz-swatch',
        className,
      )}
    />
  );
}

/** "Petrol 95 6,000 L · Diesel 5,000 L" */
export function LitresLine({ stop, className }: { stop: Stop; className?: string }) {
  const fuelName = useFuelName();
  return (
    <span className={cn('tabular-nums', className)}>
      {stop.quantities
        .filter((q) => q.final_l > 0)
        .map((q) => `${fuelName(q.fuel_type_id)} ${formatLitres(q.final_l)}`)
        .join(' · ')}
    </span>
  );
}

/** "? Uncertain forecast", small, in a line of details (FR-23). */
export const UncertainMark = () => (
  <span className="inline-flex items-center gap-1 rounded-full border border-dashed border-line-strong/70 px-2 py-0.5 font-semibold text-ink">
    <CircleHelp aria-hidden className="size-3" /> Uncertain forecast
  </span>
);

const DECISION = {
  pending: { label: 'Pending', className: 'border border-dashed border-line-strong/70 text-ink' },
  approved: { label: 'Approved', className: 'bg-navy-900 text-panel' },
  rejected: { label: 'Rejected', className: 'bg-navy-tint-strong text-muted' },
} as const;

/** Decision status of a recommended action; navy and neutral only (never risk colors). */
export function DecisionChip({ status }: { status: Stop['decision_status'] }) {
  const d = DECISION[status];
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center rounded-full px-2.5 text-caption font-semibold',
        d.className,
      )}
    >
      {d.label}
    </span>
  );
}

const REJECTED = fillTemplate('TPL-UNS-02', {});

/** The whole sentence of one fuel left out: rejected, the station's only gap, or nothing served at all. */
function unservedSentence(
  u: PlanView['unserved'][number],
  served: boolean,
  fuelName: (id: string) => string,
): string {
  // TPL-UNS-02 is a full sentence: a rejected delivery is not promised for tomorrow (FR-82).
  if (u.reason === REJECTED) return `${u.station_id}: ${REJECTED}`;
  return served
    ? fillTemplate('TPL-UNS-03', {
        station: u.station_id,
        fuel: fuelName(u.fuel_type_id),
        reason: u.reason,
      })
    : fillTemplate('TPL-UNS-01', { station: u.station_id, reason: u.reason });
}

/** One line per unserved station, with its reason in full (FR-38). */
export function unservedLines(view: PlanView, fuelName: (id: string) => string) {
  const served = new Set(
    view.routes
      .flatMap((r) => r.stops)
      .filter((s) => s.decision_status !== 'rejected' && s.quantities.some((q) => q.final_l > 0))
      .map((s) => s.station_id),
  );
  const lines = new Map<
    string,
    { station_id: string; risk: PlanView['unserved'][number]['risk_level']; sentence: string }
  >();
  // The list is per fuel: two fuels with the same sentence make one line, with the highest risk.
  for (const u of view.unserved) {
    const sentence = unservedSentence(u, served.has(u.station_id), fuelName);
    const line = lines.get(sentence);
    if (!line) lines.set(sentence, { station_id: u.station_id, risk: u.risk_level, sentence });
    else if (RISK_ORDER[u.risk_level] < RISK_ORDER[line.risk]) line.risk = u.risk_level;
  }
  return [...lines.values()];
}

export function UnservedList({
  view,
  selected,
  className,
}: {
  view: PlanView;
  selected?: string | null;
  className?: string;
}) {
  const lines = unservedLines(view, useFuelName());
  if (lines.length === 0) return null;
  return (
    <section aria-label="Not served today" className={className}>
      <h2 className="flex flex-wrap items-center gap-x-2 text-body font-semibold text-ink">
        <CircleSlash aria-hidden className="size-4" />
        Not served today ({new Set(lines.map((l) => l.station_id)).size})
        <span className="whitespace-nowrap text-caption font-normal text-muted">
          for {formatDay(view.plan.delivery_day)}
        </span>
      </h2>
      <ul className="mt-1.5 flex flex-col gap-1.5">
        {lines.map((l) => (
          <li
            key={l.sentence}
            className={cn(
              'rounded-control bg-cream px-3 py-2 text-caption text-ink transition-shadow duration-200',
              selected === l.station_id && 'ring-2 ring-navy-900',
            )}
          >
            <p>
              <RiskBadge level={l.risk} className="mr-1.5 py-0 align-[1px]" />
              {l.sentence}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
