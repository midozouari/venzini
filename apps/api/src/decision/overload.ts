// FR-77, BR-21: no approval on an overloaded tanker (docs/phase-7-plan.md, Q3). Pure.
import { formatLitres, formatNumber, type PlanView } from '@venzini/contracts';
import { VenziniError } from '../core/errors/venzini-error';
import { fewestToRemove } from '../routing/engine/compartments';

type RouteView = PlanView['routes'][number];

/** The first trip that blocks an approval: of this tanker (both its trips count), or of any. */
export function blockingTrip(view: PlanView, tankerId?: string): RouteView | undefined {
  const blocked = new Set(
    view.risks.filter((r) => r.blocks_approval).flatMap((r) => r.affected.routes),
  );
  return view.routes.find(
    (r) => blocked.has(r.route_id) && (tankerId === undefined || r.tanker_id === tankerId),
  );
}

/** ERR-PLAN-04 with the load, the capacity and what to take off, as the risk says it (Eq. 30, BR-31). */
export function overloadError(
  { tanker_id, load, stops }: RouteView,
  fuelName: (id: string) => string,
): VenziniError {
  const byFuel = new Map<string, number>();
  for (const q of stops.flatMap((s) => s.quantities))
    byFuel.set(q.fuel_type_id, (byFuel.get(q.fuel_type_id) ?? 0) + q.final_l);
  const loaded = [...byFuel].filter(([, l]) => l > 0).sort(([a], [b]) => a.localeCompare(b));
  const excess = fewestToRemove(
    load.compartments.map((c) => c.size_l),
    loaded,
  );
  if (load.assigned_l <= load.capacity_l)
    return new VenziniError(
      'ERR-PLAN-04',
      {
        tanker: tanker_id,
        excess: excess.map(([fuel, l]) => `${formatLitres(l)} of ${fuelName(fuel)}`).join(' and '),
      },
      { variant: 'compartments' },
    );
  return new VenziniError('ERR-PLAN-04', {
    tanker: tanker_id,
    load: formatNumber(load.assigned_l),
    capacity: formatNumber(load.capacity_l),
    excess: formatNumber(excess.reduce((sum, [, l]) => sum + l, 0)),
  });
}
