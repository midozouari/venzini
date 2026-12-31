// Warehouse stock allocation (ALG-03 Eq. 18 and 19, SDD 5.9.3; FR-26, FR-33, FR-34, BR-08, BR-17, BR-24).
//
// Rule a (docs/sdd-deviations.md, P6-T1): one warehouse per station and plan, chosen by its most urgent fuel.
// - Deciding fuel: the requested fuel with the fewest hours to stockout (null last); ties: the larger
//   request, then the fuel ID.
// - Warehouse: the closest one with at least 100 L of the deciding fuel left when the station's turn comes;
//   distance ties: the lower warehouse ID. If none has it, that fuel is no_stock and the next most urgent
//   requested fuel decides.
// - The other fuels come from the same warehouse, on the same tanker (BR-24); below 100 L there: no_stock.
// Each fuel gets what it asked for or what is left, in whole 100 L (Eq. 19, TBL-21), then the size cap
// (point c). Litres fixed by the manager (P7) are never rounded, reduced or capped: the station's warehouse must
// have all of them left, and one tanker must be able to hold them. Stock is taken only when the station is placed on
// a trip (point b): a station that fits no trip gives it back before the next station's turn.
import { sizeCap, type Load } from './compartments';
import { byText, fixedFuels, floorStep, LITRE_STEP, type Network } from './network';
import type { Pairing } from './preflight';
import type {
  FallbackFuel,
  FuelRequest,
  RoutingStation,
  StopQuantityResult,
  UnservedFuel,
} from './routing-types';

/** The stock left per warehouse and fuel. Without the stock check (tests only) it never runs out. */
export class StockLedger {
  /** Warehouse ID → fuel ID → litres taken. */
  private readonly taken = new Map<string, ReadonlyMap<string, number>>();

  constructor(
    private readonly net: Network,
    private readonly enforced = true,
  ) {}

  remaining(warehouseId: string, fuelTypeId: string): number {
    if (!this.enforced) return Number.MAX_SAFE_INTEGER;
    const taken = this.taken.get(warehouseId)?.get(fuelTypeId) ?? 0;
    return this.net.stock(warehouseId, fuelTypeId) - taken;
  }

  take(warehouseId: string, quantities: readonly StopQuantityResult[]): void {
    const taken = new Map(this.taken.get(warehouseId));
    for (const q of quantities) taken.set(q.fuelTypeId, (taken.get(q.fuelTypeId) ?? 0) + q.litres);
    this.taken.set(warehouseId, taken);
  }

  /** The stock of a stop taken out of the plan. */
  giveBack(warehouseId: string, quantities: readonly StopQuantityResult[]): void {
    this.take(
      warehouseId,
      quantities.map((q) => ({ ...q, litres: -q.litres })),
    );
  }

  /** What one warehouse has given, to come back to it later. */
  save(warehouseId: string): ReadonlyMap<string, number> {
    return this.taken.get(warehouseId) ?? new Map<string, number>();
  }

  restore(warehouseId: string, saved: ReadonlyMap<string, number>): void {
    this.taken.set(warehouseId, saved);
  }
}

/** Fuels by urgency: fewest hours to stockout (null last), larger request, fuel ID. */
export function byUrgency(a: FuelRequest, b: FuelRequest): number {
  if (a.hoursToStockout !== b.hoursToStockout) {
    if (a.hoursToStockout === null) return 1;
    if (b.hoursToStockout === null) return -1;
    return a.hoursToStockout - b.hoursToStockout;
  }
  return b.requestedL - a.requestedL || byText(a.fuelTypeId, b.fuelTypeId);
}

interface Allocation {
  warehouseId: string;
  /** In fuel ID order, each above 0 except the fuels the manager set to 0. */
  quantities: StopQuantityResult[];
  fallbacks: FallbackFuel[];
}

interface AllocationOutcome {
  /** Null when no fuel can be given. */
  allocation: Allocation | null;
  unserved: UnservedFuel[];
}

interface AllocationRules {
  closestWarehouse: boolean;
  homeWarehouse: boolean;
}

export interface AllocationContext {
  net: Network;
  ledger: StockLedger;
  pairing: Pairing;
  rules: AllocationRules;
}

const unservedAs = (
  stationId: string,
  fuels: readonly FuelRequest[],
  reason: UnservedFuel['reason'],
): UnservedFuel[] => fuels.map((f) => ({ stationId, fuelTypeId: f.fuelTypeId, reason }));

/** The warehouse order of the deciding fuel: by distance (Eq. 18), or by ID without that rule (tests only). */
function candidateWarehouses(ctx: AllocationContext, stationId: string): string[] {
  const byDistance = ctx.net.warehousesByDistance(stationId);
  return ctx.rules.closestWarehouse ? byDistance : [...byDistance].sort(byText);
}

/** The tankers that may serve a station of this warehouse (BR-18, BR-19). */
function tankersFor(ctx: AllocationContext, warehouseId: string) {
  const pairs = ctx.rules.homeWarehouse
    ? (ctx.pairing.pairs.get(warehouseId) ?? [])
    : [...ctx.pairing.pairs.values()].flat();
  return pairs.map((p) => p.tanker).sort((a, b) => byText(a.tankerId, b.tankerId));
}

/** What a station needs from a warehouse for one fuel: its fixed litres, or at least 100 L. */
export const enoughL = (f: FuelRequest) => f.fixedL ?? LITRE_STEP;

/** Does this warehouse have all the fixed litres of the station left? True for a station without any. */
export const holdsFixed = (ledger: StockLedger, warehouseId: string, station: RoutingStation) =>
  fixedFuels(station).every((f) => ledger.remaining(warehouseId, f.fuelTypeId) >= f.fixedL!);

/** The deciding fuel and its warehouse; the more urgent fuels that no such warehouse has are no_stock. */
function decide(
  ctx: AllocationContext,
  station: RoutingStation,
  requested: readonly FuelRequest[],
): { index: number; warehouseId: string } | null {
  const order = candidateWarehouses(ctx, station.stationId).filter((w) =>
    holdsFixed(ctx.ledger, w, station),
  );
  for (let i = 0; i < requested.length; i++) {
    const fuel = requested[i]!;
    const w = order.find((id) => ctx.ledger.remaining(id, fuel.fuelTypeId) >= enoughL(fuel));
    if (w) return { index: i, warehouseId: w };
  }
  return null;
}

/**
 * TPL-FB-01 is true only when every warehouse closer than the one used has less than 100 L of the fuel: then
 * the nearest warehouse "has none left".
 */
function fallbacksOf(
  ctx: AllocationContext,
  stationId: string,
  warehouseId: string,
  quantities: readonly StopQuantityResult[],
): FallbackFuel[] {
  const order = ctx.net.warehousesByDistance(stationId);
  const closer = order.slice(0, order.indexOf(warehouseId));
  if (closer.length === 0) return [];
  return quantities
    .filter((q) => closer.every((w) => ctx.ledger.remaining(w, q.fuelTypeId) < LITRE_STEP))
    .map((q) => ({
      stationId,
      fuelTypeId: q.fuelTypeId,
      warehouseId,
      nearestWarehouseId: order[0]!,
    }));
}

/** Why no empty tanker can hold the fixed litres of a station. */
function fixedTooLarge(
  ctx: AllocationContext,
  station: RoutingStation,
  warehouseId: string,
): UnservedFuel['reason'] {
  const needL = fixedFuels(station).reduce((s, f) => s + f.fixedL!, 0);
  const maxFreeL = Math.max(...tankersFor(ctx, warehouseId).map((t) => t.capacityL));
  return needL > maxFreeL
    ? { code: 'capacity', warehouseId, needL, maxFreeL }
    : { code: 'compartments', warehouseId };
}

/** Eq. 19 at the chosen warehouse, then the size cap (point c): the deciding fuel first, after the fixed ones. */
function quantitiesAt(
  ctx: AllocationContext,
  station: RoutingStation,
  warehouseId: string,
  fuels: readonly FuelRequest[],
): { given: StopQuantityResult[]; unserved: UnservedFuel[] } {
  const unserved: UnservedFuel[] = [];
  const stocked: [FuelRequest, number][] = [];
  const fixed = fuels.filter((f) => f.fixedL !== undefined);
  for (const f of [...fixed, ...fuels.filter((x) => x.fixedL === undefined)]) {
    const litres =
      f.fixedL ??
      floorStep(Math.min(f.requestedL, ctx.ledger.remaining(warehouseId, f.fuelTypeId)));
    if (f.fixedL !== undefined || litres >= LITRE_STEP) stocked.push([f, litres]);
    else unserved.push(...unservedAs(station.stationId, [f], { code: 'no_stock', warehouseId }));
  }
  const request: Load = stocked.map(([f, l]) => [f.fuelTypeId, l]);
  const cap = sizeCap(tankersFor(ctx, warehouseId), request, fixed.length);
  const given: StopQuantityResult[] = [];
  stocked.forEach(([f, litres], i) => {
    // The cap of fixed litres is all of them or 0, so 100 L (or less, when fewer are fixed) tells the two apart.
    if (cap[i]! >= Math.min(enoughL(f), LITRE_STEP))
      given.push({ fuelTypeId: f.fuelTypeId, requestedL: f.requestedL, litres: cap[i]! });
    else
      unserved.push(
        ...unservedAs(
          station.stationId,
          [f],
          f.fixedL === undefined
            ? { code: 'capacity', warehouseId, needL: litres, maxFreeL: cap[i]! }
            : fixedTooLarge(ctx, station, warehouseId),
        ),
      );
  });
  return { given, unserved };
}

/**
 * The warehouse a no_stock reason names: null when none has 100 L of the fuel. Another warehouse can still have it
 * when the fixed litres of the station keep it away from there.
 */
const namedWarehouse = (
  ctx: AllocationContext,
  station: RoutingStation,
  f: FuelRequest,
  chosen: string,
): string | null =>
  fixedFuels(station).length > 0 &&
  ctx.net.warehouses.some((w) => ctx.ledger.remaining(w.warehouseId, f.fuelTypeId) >= LITRE_STEP)
    ? chosen
    : null;

/** No warehouse can serve the station: each fuel with its own true reason. */
function nowhere(station: RoutingStation, requested: readonly FuelRequest[]): UnservedFuel[] {
  return requested.flatMap((f) =>
    unservedAs(
      station.stationId,
      [f],
      f.fixedL === undefined ? { code: 'no_stock', warehouseId: null } : { code: 'short_stock' },
    ),
  );
}

/** Rule a, Eq. 19 and the size cap for one station, in its priority turn. */
export function allocate(ctx: AllocationContext, station: RoutingStation): AllocationOutcome {
  const requested = ctx.net.wantedFuels(station.stationId).toSorted(byUrgency);
  const zero = station.fuels.filter((f) => f.fixedL === 0);
  const setToZero = unservedAs(station.stationId, zero, { code: 'set_to_zero' });
  const decision = decide(ctx, station, requested);
  if (!decision)
    return { allocation: null, unserved: [...nowhere(station, requested), ...setToZero] };
  const { index, warehouseId } = decision;
  const missing = requested.slice(0, index).flatMap((f) =>
    unservedAs(station.stationId, [f], {
      code: 'no_stock',
      warehouseId: namedWarehouse(ctx, station, f, warehouseId),
    }),
  );
  const rest = requested.slice(index);
  if (tankersFor(ctx, warehouseId).length === 0)
    return {
      allocation: null,
      unserved: [
        ...missing,
        ...unservedAs(station.stationId, rest, { code: 'no_pair', warehouseId }),
        ...setToZero,
      ],
    };
  const { given, unserved } = quantitiesAt(ctx, station, warehouseId, rest);
  if (given.length === 0)
    return { allocation: null, unserved: [...missing, ...unserved, ...setToZero] };
  // A fuel set to 0 keeps its row at the stop, so its litres can be raised again.
  const rows = [
    ...given,
    ...zero.map((f) => ({ fuelTypeId: f.fuelTypeId, requestedL: f.requestedL, litres: 0 })),
  ];
  return {
    allocation: {
      warehouseId,
      quantities: rows.sort((a, b) => byText(a.fuelTypeId, b.fuelTypeId)),
      fallbacks: fallbacksOf(ctx, station.stationId, warehouseId, given),
    },
    unserved: [...missing, ...unserved],
  };
}
