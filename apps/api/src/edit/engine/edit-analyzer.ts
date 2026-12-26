// ALG-06, risk analysis (SDD 5.9.6, Eq. 30 to 34; SRS 6.12, FR-61 to FR-63, D-18): the edited plan against the
// optimal plan it was copied from. Only what the edit causes is a risk; a problem the optimal plan already had
// is not reported. Codes and values only: the sentences come from MOD-EXPL (edit-reasons.ts).
//
// Pure (SDD Appendix B, ADR-02).
import { increaseSeverity, latenessSeverity, type Severity } from '@venzini/contracts';
import { changePct } from '../../cost/engine/cost-calculator';
import { fewestToRemove, type Load } from '../../routing/engine/compartments';
import { loadOf } from '../../routing/engine/construction';
import type {
  PlannedRoute,
  PlannedStop,
  RoutingProblem,
  RoutingResult,
  RoutingStation,
  TripRef,
} from '../../routing/engine/routing-types';

/** What a risk touches (FR-65); a segment is the leg that arrives at the stop, counted from 0. */
export interface Affected {
  trips: readonly TripRef[];
  stations: readonly string[];
  segments: readonly (TripRef & { index: number })[];
}

/** The values behind each risk; each one is in the data of the two plans or of the problem. */
export type RiskFacts =
  /** BR-06 (`capacity`) or BR-31 (`compartments`: the total fits, its split does not); blocks approval. */
  | {
      type: 'RISK-01';
      trip: TripRef;
      over: 'capacity' | 'compartments';
      loadL: number;
      capacityL: number;
      /** The fewest litres to take off so that the load fits, per fuel. */
      excess: Load;
    }
  /** Reached `lateMin` minutes after its first delivered fuel runs out. */
  | { type: 'RISK-02'; stationId: string; fuelTypeId: string; lateMin: number }
  | {
      type: 'RISK-03';
      stationId: string;
      arrivalMin: number;
      openMin: number;
      closeMin: number;
    }
  | { type: 'RISK-04'; stationId: string; lateMin: number }
  /** Hundredths of a km (05), minutes (06) or cents (07) above the optimal plan. */
  | { type: 'RISK-05' | 'RISK-06' | 'RISK-07'; increase: number; pct: number };

export type EditRisk = RiskFacts & { severity: Severity; affected: Affected };

const refOf = ({ tankerId, tripNo }: PlannedRoute): TripRef => ({ tankerId, tripNo });

/** Eq. 30: the load is above the capacity, or its fuels cannot share the compartments. */
function overload(problem: RoutingProblem, route: PlannedRoute): EditRisk[] {
  const tanker = problem.tankers.find((t) => t.tankerId === route.tankerId)!;
  const sizes = tanker.compartments.map((c) => c.sizeL);
  const excess = fewestToRemove(sizes, loadOf(route.stops.map(withLitres)));
  if (excess.length === 0) return [];
  const capacityL = sizes.reduce((sum, size) => sum + size, 0);
  const trip = refOf(route);
  return [
    {
      type: 'RISK-01',
      severity: 'high',
      trip,
      over: route.litres > capacityL ? 'capacity' : 'compartments',
      loadL: route.litres,
      capacityL,
      excess,
      affected: { trips: [trip], stations: route.stops.map((s) => s.stationId), segments: [] },
    },
  ];
}

const withLitres = (s: PlannedStop) => ({
  ...s,
  litres: s.quantities.reduce((sum, q) => sum + q.litres, 0),
});

/** The first delivered fuel to run out, and its minute of the delivery day; null when none does in the week. */
function firstStockout(station: RoutingStation, stop: PlannedStop) {
  const delivered = stop.quantities.filter((q) => q.litres > 0).map((q) => q.fuelTypeId);
  let first: { fuelTypeId: string; atMin: number } | null = null;
  for (const { fuelTypeId, hoursToStockout: hours } of station.fuels) {
    if (hours === null || !delivered.includes(fuelTypeId)) continue;
    if (first === null || hours * 60 < first.atMin) first = { fuelTypeId, atMin: hours * 60 };
  }
  return first;
}

/** Eq. 31 to 33 for one stop, against the same station in the optimal plan. */
function stopRisks(
  station: RoutingStation,
  stop: PlannedStop,
  optimalArrival: number,
  affected: Affected,
): EditRisk[] {
  const { stationId, arrivalMin } = stop;
  const risks: EditRisk[] = [];
  const stockout = firstStockout(station, stop);
  if (stockout && arrivalMin > stockout.atMin && optimalArrival <= stockout.atMin)
    risks.push({
      type: 'RISK-02',
      severity: 'high',
      stationId,
      fuelTypeId: stockout.fuelTypeId,
      // Whole minutes since the minute the tank runs dry: at least 1.
      lateMin: arrivalMin - Math.floor(stockout.atMin),
      affected,
    });
  const { windowOpenMin: openMin, windowCloseMin: closeMin } = station;
  const outside = (at: number) => at < openMin || at > closeMin;
  if (outside(arrivalMin) && !outside(optimalArrival))
    risks.push({
      type: 'RISK-03',
      severity: 'high',
      stationId,
      arrivalMin,
      openMin,
      closeMin,
      affected,
    });
  const lateMin = arrivalMin - optimalArrival;
  if (lateMin > 0)
    risks.push({
      type: 'RISK-04',
      severity: latenessSeverity(lateMin),
      stationId,
      lateMin,
      affected,
    });
  return risks;
}

const figuresOf = (r: PlannedRoute) =>
  [r.kmHundredths, r.minutes, ...r.stops.map((s) => s.stationId)].join('|');

/** Eq. 34 on the plan totals. The cost is the shown one, as in the comparison panel (Eq. 28 and 29). */
function totalRisks(optimal: RoutingResult, edited: RoutingResult): EditRisk[] {
  const before = new Map(optimal.routes.map((r) => [`${r.tankerId}|${r.tripNo}`, figuresOf(r)]));
  const changed = edited.routes.filter(
    (r) => before.get(`${r.tankerId}|${r.tripNo}`) !== figuresOf(r),
  );
  const affected = { trips: changed.map(refOf), stations: [], segments: [] };
  const measures = [
    ['RISK-05', optimal.totals.kmHundredths, edited.totals.kmHundredths],
    ['RISK-06', optimal.totals.minutes, edited.totals.minutes],
    // Without a price or a consumption there is no cost to compare (ERR-DATA-03).
    ['RISK-07', optimal.cost?.cents ?? 0, edited.cost?.cents ?? 0],
  ] as const;
  return measures.flatMap(([type, from, to]): EditRisk[] => {
    const pct = changePct(from, to);
    if (pct === null || to <= from) return [];
    return [{ type, severity: increaseSeverity(pct), increase: to - from, pct, affected }];
  });
}

/**
 * The risks of an edited plan: trips, then stops in the order of the plan, then the totals. Empty means
 * FR-66, "No risk: ...".
 */
export function analyseEdit(
  problem: RoutingProblem,
  optimal: RoutingResult,
  edited: RoutingResult,
): EditRisk[] {
  const stations = new Map(problem.stations.map((s) => [s.stationId, s]));
  const arrivals = new Map(
    optimal.routes.flatMap((r) => r.stops.map((s) => [s.stationId, s.arrivalMin] as const)),
  );
  return [
    ...edited.routes.flatMap((r) => overload(problem, r)),
    ...edited.routes.flatMap((r) =>
      r.stops.flatMap((stop, index) => {
        const { stationId } = stop;
        const affected = {
          trips: [refOf(r)],
          stations: [stationId],
          segments: [{ ...refOf(r), index }],
        };
        return stopRisks(stations.get(stationId)!, stop, arrivals.get(stationId)!, affected);
      }),
    ),
    ...totalRisks(optimal, edited),
  ];
}
