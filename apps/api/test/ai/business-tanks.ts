// TC-AI-05: the tanks of the 28-day simulation, minute by minute, and what is measured on them
// (docs/ai-evaluation.md). A level is kept in 1/1440 of a litre, so a day's sales spread over its 1,440
// minutes are whole numbers: litres in = litres sold + stock, exactly.
import type { RoutingResult } from '../../src/routing/engine/routing-types';
import { tankKey } from '../../src/risk/network-view';

export const DAY_MIN = 1440;

export interface SimTank {
  key: string;
  capacityL: number;
  startL: number;
  /** BG-02: safety stock + the average weekly sales before the period. */
  targetL: number;
  /** Litres asked for on each day of the period. */
  demandL: readonly number[];
}

/** Everything in 1/1440 L, except the counts and the minutes. */
export interface TankTotals {
  level: number;
  deliveredL: number;
  sold: number;
  lost: number;
  timesEmpty: number;
  emptyMin: number;
  /** Sums over the minutes of the period. */
  levelSum: number;
  aboveSum: number;
}

export const startTotals = (tank: SimTank): TankTotals => ({
  level: tank.startL * DAY_MIN,
  deliveredL: 0,
  sold: 0,
  lost: 0,
  timesEmpty: 0,
  emptyMin: 0,
  levelSum: 0,
  aboveSum: 0,
});

/** Litres entering a tank, by minute of the day. */
export type Arrivals = ReadonlyMap<number, number>;

/** One minute: the delivery first, then the measures, then the sales of the minute. */
function minute(tank: SimTank, t: TankTotals, inL: number, wanted: number): void {
  t.level += inL * DAY_MIN;
  t.deliveredL += inL;
  if (t.level > tank.capacityL * DAY_MIN) throw new Error(`${tank.key} is above its capacity`);
  t.levelSum += t.level;
  t.aboveSum += Math.max(0, t.level - tank.targetL * DAY_MIN);
  if (t.level === 0) t.emptyMin++;
  const sold = Math.min(t.level, wanted);
  if (t.level > 0 && sold === t.level) t.timesEmpty++;
  t.level -= sold;
  t.sold += sold;
  t.lost += wanted - sold;
}

/** One day of a tank; the litres really sold, as the sales table would hold them (whole litres). */
export function simulateDay(tank: SimTank, t: TankTotals, day: number, arrivals: Arrivals): number {
  const before = t.sold;
  // D litres a day = D units of 1/1440 L a minute.
  for (let m = 0; m < DAY_MIN; m++) minute(tank, t, arrivals.get(m) ?? 0, tank.demandL[day]!);
  return Math.round((t.sold - before) / DAY_MIN);
}

/** The deliveries of a plan by tank, at the planned arrivals. */
export function arrivalsOf(plan: Pick<RoutingResult, 'routes'>): Map<string, Map<number, number>> {
  const byTank = new Map<string, Map<number, number>>();
  for (const stop of plan.routes.flatMap((r) => r.stops)) {
    if (stop.arrivalMin >= DAY_MIN) throw new Error(`${stop.stationId} is reached after midnight`);
    for (const q of stop.quantities)
      byTank.set(tankKey(stop.stationId, q.fuelTypeId), new Map([[stop.arrivalMin, q.litres]]));
  }
  return byTank;
}
