// API-19 totals (FR-85, SDD 5.6.4): sums of the station forecasts of one fuel, per warehouse or for the
// network. Pure: ForecastService gives the forecasts.
import { type ForecastTotals, isUncertain, round1 } from '@venzini/contracts';

/** One station's forecast, as the totals need it. */
export interface TotalsMember {
  stationId: string;
  servingWarehouseId: string | null;
  overallConfidence: number;
  daily: readonly { date: string; litres: number; band_low: number; band_high: number }[];
}

type Group = ForecastTotals['groups'][number];

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

/**
 * One group: per day the total litres, the band as the sum of the lows and the sum of the highs, and the
 * uncertain share = litres of uncertain forecasts ÷ total litres × 100, to one decimal (FR-85); 0 when
 * the day's total is 0.
 */
export function totalsGroup(warehouseId: string | null, members: readonly TotalsMember[]): Group {
  const days = members[0]?.daily.map((d) => d.date) ?? [];
  return {
    warehouse_id: warehouseId,
    days: days.map((date, i) => {
      const day = (m: TotalsMember) => m.daily[i]!;
      const total = sum(members.map((m) => day(m).litres));
      const uncertain = sum(
        members.filter((m) => isUncertain(m.overallConfidence)).map((m) => day(m).litres),
      );
      return {
        date,
        total_l: total,
        band_low: sum(members.map((m) => day(m).band_low)),
        band_high: sum(members.map((m) => day(m).band_high)),
        uncertain_share_pct: total > 0 ? round1((uncertain / total) * 100) : 0,
      };
    }),
  };
}

export interface TotalsRequest {
  level: 'network' | 'warehouse';
  /** Only this warehouse's group (warehouse level). */
  warehouse?: string;
  /** False for a dispatcher (D-17): no null group, no station in `excluded`. */
  stationLevel: boolean;
}

/**
 * The groups of a totals answer. Network: one group (null) with every forecast. Warehouse: one group per
 * serving warehouse with at least one forecast, in ID order; a manager also gets a null group for the
 * stations without a serving warehouse, so the groups add up to the network total. Groups without a
 * forecast are left out.
 */
export function totalsGroups(request: TotalsRequest, members: readonly TotalsMember[]): Group[] {
  if (members.length === 0) return [];
  if (request.level === 'network') return [totalsGroup(null, members)];
  const warehouses = [
    ...new Set(members.map((m) => m.servingWarehouseId).filter((w): w is string => w !== null)),
  ]
    .filter((w) => request.warehouse === undefined || w === request.warehouse)
    .sort((a, b) => a.localeCompare(b));
  const groups = warehouses.map((w) =>
    totalsGroup(
      w,
      members.filter((m) => m.servingWarehouseId === w),
    ),
  );
  const unserved = members.filter((m) => m.servingWarehouseId === null);
  if (request.stationLevel && request.warehouse === undefined && unserved.length > 0)
    groups.push(totalsGroup(null, unserved));
  return groups;
}
