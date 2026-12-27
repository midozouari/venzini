// PlanValidator, loads: quantities (QTY, BR-04), capacity (BR-06) and compartments (BR-31).
import type {
  PlannedRoute,
  RoutingStation,
  RoutingTanker,
  StopQuantityResult,
} from '../routing-types';
import type { Report, RuleRisk } from './violation';
import { STEP, sum, type View } from './view';

/** QTY and BR-04 for one delivered quantity. */
function checkQuantity(
  stopId: string,
  station: RoutingStation | undefined,
  q: StopQuantityResult,
  report: Report,
) {
  const label = `${stopId} ${q.fuelTypeId}`;
  const req = station?.fuels.find((f) => f.fuelTypeId === q.fuelTypeId);
  if (!req || (req.requestedL <= 0 && req.fixedL === undefined))
    return report('QTY', `${label} was not requested`);
  // The manager chose these litres: any whole number, above or below the request (checkFixed).
  if (req.fixedL === undefined) {
    if (q.litres <= 0 || q.litres % STEP !== 0) report('QTY', `${label}: ${q.litres} L`);
    if (q.litres > req.requestedL) report('QTY', `${label} above its request`);
  }
  if (q.litres > req.capacityL - req.levelL) report('BR-04', `${label} above free storage`);
}

/** QTY and BR-04: requested fuels only, in whole 100 L above 0, never above the request or the free space. */
export function checkQuantities(v: View, report: Report) {
  for (const r of v.result.routes)
    for (const stop of r.stops) {
      const station = v.stations.get(stop.stationId);
      if (!station) report('QTY', `${stop.stationId} is not a station of the problem`);
      const isZero = (fuel: string) =>
        station?.fuels.find((f) => f.fuelTypeId === fuel)?.fixedL === 0;
      // Fuels the manager set to 0 keep their row, but alone they are no reason to stop there.
      if (stop.quantities.every((q) => isZero(q.fuelTypeId)))
        report('QTY', `${stop.stationId} has a stop without fuel`);
      for (const q of stop.quantities) checkQuantity(stop.stationId, station, q, report);
    }
}

function loadByFuel(r: PlannedRoute): Map<string, number> {
  const byFuel = new Map<string, number>();
  for (const q of r.stops.flatMap((s) => s.quantities))
    byFuel.set(q.fuelTypeId, (byFuel.get(q.fuelTypeId) ?? 0) + q.litres);
  return byFuel;
}

/** Can these compartments hold the litres of each fuel, one fuel per compartment? Every sharing is tried. */
export function canHold(sizes: readonly number[], litres: readonly number[]): boolean {
  const base = litres.length + 1;
  for (let code = 0; code < base ** sizes.length; code++) {
    const space = litres.map(() => 0);
    let c = code;
    for (const size of sizes) {
      const f = (c % base) - 1;
      if (f >= 0) space[f]! += size;
      c = Math.floor(c / base);
    }
    if (space.every((s, f) => s >= litres[f]!)) return true;
  }
  return false;
}

/** BR-31: the compartments are the tanker's, none above its size, no litres without a fuel. */
function checkCompartmentRows(
  tanker: RoutingTanker,
  r: PlannedRoute,
  overload: RuleRisk | undefined,
  report: Report,
) {
  const label = `${r.tankerId} trip ${r.tripNo}`;
  const sizes = new Map(tanker.compartments.map((c) => [c.position, c.sizeL]));
  const positions = new Set(r.compartments.map((c) => c.position));
  if (positions.size !== r.compartments.length || positions.size !== sizes.size)
    report('BR-31', `${label}: compartments do not match the tanker`);
  for (const c of r.compartments) {
    if (sizes.get(c.position) !== c.sizeL)
      report('BR-31', `${label} compartment ${c.position}: wrong size`);
    if (c.litres > c.sizeL)
      report(
        'BR-31',
        `${label} compartment ${c.position}: ${c.litres} L in ${c.sizeL} L`,
        overload,
      );
    if (c.fuelTypeId === null && c.litres !== 0)
      report('BR-31', `${label} compartment ${c.position}: litres without a fuel`);
  }
}

/** BR-31: each fuel's compartments hold exactly its load, and no compartment holds a fuel not loaded. */
function checkCompartmentFuels(
  r: PlannedRoute,
  byFuel: Map<string, number>,
  overload: RuleRisk | undefined,
  report: Report,
) {
  const label = `${r.tankerId} trip ${r.tripNo}`;
  // With more fuels than compartments, some fuel has none.
  const noRoom = byFuel.size > r.compartments.length;
  for (const [fuel, litres] of byFuel) {
    const held = sum(r.compartments.filter((c) => c.fuelTypeId === fuel).map((c) => c.litres));
    if (held !== litres)
      report(
        'BR-31',
        `${label}: ${fuel} ${litres} L, compartments hold ${held} L`,
        held === 0 && noRoom ? overload : undefined,
      );
  }
  if (r.compartments.some((c) => c.fuelTypeId !== null && !byFuel.has(c.fuelTypeId)))
    report('BR-31', `${label}: a compartment holds a fuel not loaded`);
}

/** BR-06 and BR-31 for one route. */
export function checkLoad(v: View, r: PlannedRoute, report: Report) {
  const tanker = v.tankers.get(r.tankerId);
  if (!tanker) return;
  const byFuel = loadByFuel(r);
  const total = sum([...byFuel.values()]);
  if (total !== r.litres)
    report('AC-16', `${r.tankerId} trip ${r.tripNo}: litres ${r.litres} ≠ ${total}`);
  const sizes = tanker.compartments.map((c) => c.sizeL);
  // Only a load that cannot fit may overfill a compartment; otherwise the compartment plan is wrong.
  const { tankerId, tripNo } = r;
  const overload: RuleRisk | undefined = canHold(sizes, [...byFuel.values()])
    ? undefined
    : { type: 'RISK-01', trip: { tankerId, tripNo } };
  if (total > sum(sizes))
    report('BR-06', `${r.tankerId} trip ${r.tripNo} carries ${total} L`, overload);
  checkCompartmentRows(tanker, r, overload, report);
  checkCompartmentFuels(r, byFuel, overload, report);
}
