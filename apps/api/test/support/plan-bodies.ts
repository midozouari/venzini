// Edits that change something, whatever the plan (P7): shared by the tests of decisions.
import type { PlanView } from '@venzini/contracts';

export const stopsOf = (v: PlanView) => v.routes.flatMap((r) => r.stops);
export const stopAt = (v: PlanView, station: string) =>
  stopsOf(v).find((s) => s.station_id === station);

/** The first stop of a trip with several goes second. */
export const reorderOf = (v: PlanView) => {
  const route = v.routes.find((r) => r.stops.length > 1)!;
  return { kind: 'reorder', stop_id: route.stops[0]!.stop_id, position: 2 } as const;
};

/** 1 L less of the first fuel of the first stop; route edits may be replaced. */
export const quantityOf = (v: PlanView) => {
  const { stop_id, quantities } = stopsOf(v)[0]!;
  const { fuel_type_id, final_l } = quantities[0]!;
  return {
    kind: 'quantity',
    stop_id,
    fuel_type_id,
    litres: final_l - 1,
    confirm_replace_route_edits: true,
  } as const;
};

/** The first stop of a trip goes first on another trip of the same warehouse. */
export const moveOf = (v: PlanView) => {
  const isNear = (from: PlanView['routes'][number]) => (to: PlanView['routes'][number]) =>
    to !== from && to.home_warehouse_id === from.home_warehouse_id;
  const from = v.routes.find((r) => v.routes.some(isNear(r)))!;
  const { route_id } = v.routes.find(isNear(from))!;
  const { stop_id } = from.stops[0]!;
  return { kind: 'move', stop_id, to_route_id: route_id, position: 1 } as const;
};
