// PlanValidator, who serves whom: tanker-driver pairs (FR-35, BR-18), one stop per station (BR-24), and every
// requested fuel delivered or listed (COMPLETE).
import type { RoutingProblem } from '../routing-types';
import type { Report } from './violation';
import { text, type View, requested } from './view';

/** The validator's own FR-35 pairing: per warehouse, tankers and drivers in ID order. */
function expectedPairs(p: RoutingProblem): { pairs: Map<string, string>; unpaired: string[] } {
  const pairs = new Map<string, string>();
  const unpaired: string[] = [];
  const tankers = [...p.tankers].sort((a, b) => text(a.tankerId, b.tankerId));
  const drivers = [...p.drivers].sort((a, b) => text(a.driverId, b.driverId));
  const homes = new Set(p.warehouses.map((w) => w.warehouseId));
  for (const w of [...homes].sort(text)) {
    const ds = drivers.filter((d) => d.homeWarehouseId === w);
    tankers
      .filter((t) => t.homeWarehouseId === w)
      .forEach((t, i) => {
        if (ds[i]) pairs.set(t.tankerId, ds[i].driverId);
        else unpaired.push(t.tankerId);
      });
  }
  unpaired.push(...tankers.filter((t) => !homes.has(t.homeWarehouseId)).map((t) => t.tankerId));
  return { pairs, unpaired: unpaired.toSorted(text) };
}

/** BR-18, BR-19, FR-35: home warehouse, available tanker, its paired driver. */
export function checkPairs(v: View, report: Report) {
  const { pairs, unpaired } = expectedPairs(v.problem);
  for (const r of v.result.routes) {
    const tanker = v.tankers.get(r.tankerId);
    if (!tanker) report('FR-35', `${r.tankerId} is not an available tanker`);
    else if (tanker.homeWarehouseId !== r.warehouseId)
      report('BR-18', `${r.tankerId} route from ${r.warehouseId}, home ${tanker.homeWarehouseId}`);
    if (pairs.get(r.tankerId) !== r.driverId)
      report('FR-35', `${r.tankerId} driven by ${r.driverId}, not its pair`);
  }
  const got = [...v.result.unpairedTankers].sort(text);
  if (got.join() !== unpaired.join())
    report('FR-35', `unpaired tankers ${got.join()} ≠ ${unpaired.join()}`);
}

/** BR-24: one stop per station in the whole plan. */
export function checkOneStop(v: View, report: Report) {
  for (const [station, stops] of v.deliveries())
    if (stops.length > 1) report('BR-24', `${station} has ${stops.length} stops`);
}

function deliveredKeys(v: View): Set<string> {
  const delivered = new Set<string>();
  for (const [stationId, stops] of v.deliveries())
    for (const [fuel] of stops[0]!.litres) delivered.add(`${stationId}|${fuel}`);
  return delivered;
}

function listedCounts(v: View): Map<string, number> {
  const listed = new Map<string, number>();
  for (const u of v.result.unserved) {
    const key = `${u.stationId}|${u.fuelTypeId}`;
    listed.set(key, (listed.get(key) ?? 0) + 1);
  }
  return listed;
}

/** COMPLETE: each requested fuel is delivered or listed unserved, never both, never twice. */
export function checkComplete(v: View, report: Report) {
  const delivered = deliveredKeys(v);
  const listed = listedCounts(v);
  for (const s of v.problem.stations)
    for (const f of requested(s)) {
      const key = `${s.stationId}|${f.fuelTypeId}`;
      const times = listed.get(key) ?? 0;
      if ((delivered.has(key) ? 1 : 0) + times !== 1)
        report('COMPLETE', `${key}: delivered ${delivered.has(key)}, listed ${times} times`);
    }
  for (const key of listed.keys()) {
    const [stationId, fuel] = key.split('|');
    const fuels = v.stations.get(stationId!)?.fuels ?? [];
    if (!fuels.some((f) => f.fuelTypeId === fuel && f.requestedL > 0))
      report('COMPLETE', `${key} listed but not requested`);
  }
}
