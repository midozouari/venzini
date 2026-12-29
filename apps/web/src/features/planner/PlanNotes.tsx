// What the manager should know about a plan (P8-T2): the fields of PlanView that are neither a stop, nor a
// station left out, nor a risk. The sentences are fixed templates; the API's own ones are shown as they are.
import { fillTemplate, type PlanView } from '@venzini/contracts';
import { Info } from 'lucide-react';
import { useFirstForecastDay } from '@/api/hooks';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogActions,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { formatDay, formatLitres, lowerFirst } from '@/lib/format';
import { useFuelName } from './parts';

export function planNotes(view: PlanView, fuelName: (id: string) => string): string[] {
  return [
    ...view.partly_served.map((p) =>
      fillTemplate('TPL-NOTE-PARTLY', {
        station: p.station_id,
        fuel: fuelName(p.fuel_type_id),
        delivered: formatLitres(p.delivered_l),
        requested: formatLitres(p.requested_l),
      }),
    ),
    ...view.data_unavailable.map(
      (d) => `Data unavailable for ${d.station_id}: ${lowerFirst(d.reason)}.`,
    ),
    ...view.unpaired_tankers.map((tanker) => fillTemplate('TPL-NOTE-PAIR', { tanker })),
    ...view.warehouse_fallbacks.map((f) => f.reason),
    ...(view.plan.time_limited ? [fillTemplate('TPL-NOTE-TIME', {})] : []),
  ];
}

/** Every note, one per line: on Approvals, where there is room. */
export function PlanNoteList({ view }: { view: PlanView }) {
  const notes = planNotes(view, useFuelName());
  if (notes.length === 0) return null;
  return (
    <section aria-label="Good to know">
      <h2 className="flex items-center gap-2 text-body font-semibold text-ink">
        <Info aria-hidden className="size-4" /> Good to know ({notes.length})
      </h2>
      <Lines notes={notes} />
    </section>
  );
}

function Lines({ notes }: { notes: string[] }) {
  return (
    <ul className="mt-1.5 flex flex-col gap-1.5">
      {notes.map((n) => (
        <li key={n} className="rounded-control bg-cream px-3 py-2 text-caption text-ink">
          {n}
        </li>
      ))}
    </ul>
  );
}

/** The same notes one click away, for the narrow column of the planner. */
export function PlanNoteButton({ view }: { view: PlanView }) {
  const notes = planNotes(view, useFuelName());
  if (notes.length === 0) return null;
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          className="-my-1 inline-flex items-center gap-1 whitespace-nowrap rounded-control text-caption font-semibold text-ink underline underline-offset-2 transition-transform duration-150 vz-lift hover:-translate-y-px hover:text-navy-900 active:scale-[.98]"
        >
          <Info aria-hidden className="size-3.5" /> Good to know ({notes.length})
        </button>
      </DialogTrigger>
      <DialogContent className="w-[560px]">
        <DialogTitle>Good to know about this plan</DialogTitle>
        <DialogDescription>
          For the delivery day {formatDay(view.plan.delivery_day)}.
        </DialogDescription>
        <div className="mt-4 max-h-[50vh] overflow-auto">
          <Lines notes={notes} />
        </div>
        <DialogActions>
          <DialogClose asChild>
            <Button variant="secondary">Close</Button>
          </DialogClose>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}

/** The hours to stockout always count from the first forecast day, also on the plan of a later day. */
export function HoursCountedFrom({ day }: { day: string }) {
  const first = useFirstForecastDay().data;
  if (!first || day <= first) return null;
  return (
    <p className="text-caption text-muted">
      Hours to stockout are counted from {formatDay(first)}, the first forecast day.
    </p>
  );
}
