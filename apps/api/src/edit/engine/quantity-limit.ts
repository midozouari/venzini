// ALG-07, maximum quantity (SDD 5.9.7, Eq. 35 to 38; SRS FR-75, FR-76, BR-28): the most litres of one fuel the
// manager may set at one stop, and which limit sets it. Counted on the current plan, edited or not.
//
// Pure (SDD Appendix B, ADR-02).
import type { BindingLimit } from '@venzini/contracts';
import type { z } from 'zod';
import { roomBeside } from '../../routing/engine/compartments';
import { loadOf } from '../../routing/engine/construction';
import type {
  PlannedRoute,
  RoutingProblem,
  RoutingResult,
} from '../../routing/engine/routing-types';

export interface QuantityLimit {
  /** Eq. 38; null when the tank level is unknown. */
  maxL: number | null;
  /** The limit equal to the maximum; ties in the order tanker, tank, warehouse. */
  binding: z.infer<typeof BindingLimit>;
  tanker: {
    tankerId: string;
    capacityL: number;
    /** What the trip carries besides this fuel of this stop. */
    assignedOtherL: number;
    /** Eq. 35; 0 when the trip is already overloaded. */
    freeL: number;
  };
  /** Eq. 36; null when the tank level is unknown. */
  tank: { freeL: number } | null;
  /** Eq. 37. */
  warehouse: { warehouseId: string; freeL: number };
}

const atLeast0 = (litres: number) => Math.max(0, litres);

/** Eq. 35: the room on the trip without this fuel of this stop. */
function tankerLimit(
  problem: RoutingProblem,
  route: PlannedRoute,
  stationId: string,
  fuelTypeId: string,
): QuantityLimit['tanker'] {
  const rest = route.stops.map((s) => {
    const quantities = s.quantities.filter(
      (q) => s.stationId !== stationId || q.fuelTypeId !== fuelTypeId,
    );
    return { ...s, quantities, litres: quantities.reduce((sum, q) => sum + q.litres, 0) };
  });
  const load = loadOf(rest).filter(([, litres]) => litres > 0);
  const sizes = problem.tankers
    .find((t) => t.tankerId === route.tankerId)!
    .compartments.map((c) => c.sizeL);
  const others = load.filter(([fuel]) => fuel !== fuelTypeId);
  const sameFuel = load.find(([fuel]) => fuel === fuelTypeId)?.[1] ?? 0;
  return {
    tankerId: route.tankerId,
    capacityL: sizes.reduce((sum, size) => sum + size, 0),
    assignedOtherL: rest.reduce((sum, s) => sum + s.litres, 0),
    freeL: atLeast0(roomBeside(sizes, others) - sameFuel),
  };
}

/** Eq. 37: the stock without what every other stop of the warehouse gets. */
function warehouseLimit(
  problem: RoutingProblem,
  plan: RoutingResult,
  { warehouseId }: PlannedRoute,
  stationId: string,
  fuelTypeId: string,
): QuantityLimit['warehouse'] {
  const stock = problem.warehouses
    .filter((w) => w.warehouseId === warehouseId)
    .flatMap((w) => w.stock.filter((s) => s.fuelTypeId === fuelTypeId))
    .reduce((sum, s) => sum + s.stockL, 0);
  const elsewhere = plan.routes
    .filter((r) => r.warehouseId === warehouseId)
    .flatMap((r) => r.stops.filter((s) => s.stationId !== stationId))
    .flatMap((s) => s.quantities.filter((q) => q.fuelTypeId === fuelTypeId))
    .reduce((sum, q) => sum + q.litres, 0);
  return { warehouseId, freeL: atLeast0(stock - elsewhere) };
}

/** Eq. 38: the first of tanker, tank and warehouse that is equal to the maximum. */
function bindingOf(maxL: number, tankerL: number, tankL: number): QuantityLimit['binding'] {
  if (tankerL === maxL) return 'tanker';
  return tankL === maxL ? 'tank' : 'warehouse';
}

/** The limit of a fuel at a station that has a stop in the plan. */
export function quantityLimit(
  problem: RoutingProblem,
  plan: RoutingResult,
  stationId: string,
  fuelTypeId: string,
): QuantityLimit {
  const route = plan.routes.find((r) => r.stops.some((s) => s.stationId === stationId));
  if (!route) throw new Error(`No stop of ${stationId}`);
  const tanker = tankerLimit(problem, route, stationId, fuelTypeId);
  const warehouse = warehouseLimit(problem, plan, route, stationId, fuelTypeId);

  // Eq. 36. A tank without a level is not in the problem (FR-14).
  const measured = problem.stations
    .find((s) => s.stationId === stationId)
    ?.fuels.find((f) => f.fuelTypeId === fuelTypeId);
  if (!measured) return { maxL: null, binding: 'unknown', tanker, tank: null, warehouse };
  const tank = { freeL: atLeast0(measured.capacityL - measured.levelL) };

  const maxL = Math.min(tanker.freeL, tank.freeL, warehouse.freeL);
  return { maxL, binding: bindingOf(maxL, tanker.freeL, tank.freeL), tanker, tank, warehouse };
}
