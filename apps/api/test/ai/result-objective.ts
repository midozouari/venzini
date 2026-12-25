// Equation 23 (SDD 5.9.4) read from a finished plan alone, for the AI tests: it never calls the planner's
// objective.ts, so it can judge it. Every sample instance has a price and every consumption.
import type { RoutingProblem, RoutingResult } from '../../src/routing/engine/routing-types';

export interface Keys {
  /** Key 1: stops after their stockout time + stations with a high-risk fuel at 0 L, each once. */
  stockouts: number;
  /** Key 2: sum of (n + 1 − rank) over the stations that asked for fuel and have no stop. */
  priorityLeft: number;
  /** Key 3: exact cost in 10⁻⁹ dollars. */
  cost: number;
}

export const compareKeys = (a: Keys, b: Keys) =>
  a.stockouts - b.stockouts || a.priorityLeft - b.priorityLeft || a.cost - b.cost;

/** 10⁻⁹ dollars per hundredth of a km. */
export const rateOf = (p: RoutingProblem, tankerId: string) =>
  Math.round(p.tankers.find((t) => t.tankerId === tankerId)!.consumptionLPerKm! * 1000) *
  Math.round(p.params.fuelPriceUsdPerL! * 10_000);

export function keysOf(p: RoutingProblem, r: RoutingResult): Keys {
  const stops = new Map(r.routes.flatMap((x) => x.stops.map((s) => [s.stationId, s])));
  let stockouts = 0;
  let priorityLeft = 0;
  for (const s of p.stations) {
    const asked = s.fuels.filter((f) => f.requestedL > 0);
    if (asked.length === 0) continue;
    const stop = stops.get(s.stationId);
    const late = stop !== undefined && s.stockoutMin !== null && stop.arrivalMin > s.stockoutMin;
    const dry = asked.some(
      (f) => f.riskLevel === 'high' && !stop?.quantities.some((q) => q.fuelTypeId === f.fuelTypeId),
    );
    if (late || dry) stockouts++;
    if (!stop) priorityLeft += p.stations.length + 1 - s.rank;
  }
  const cost = r.routes.reduce((sum, x) => sum + x.kmHundredths * rateOf(p, x.tankerId), 0);
  return { stockouts, priorityLeft, cost };
}
