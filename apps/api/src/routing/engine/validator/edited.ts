// PlanValidator, edited plans (P7; SDD 5.9.6, Eq. 30 to 32; FR-57, FR-62): the risks shown are exactly the rules
// the edit broke. RISK-02 has no hard rule behind it, so it is worked out again here.
import type { PlannedStop, RoutingResult, RoutingStation } from '../routing-types';
import type { PlanValidator, RuleRisk, Violation } from './violation';
import type { View } from './view';

type Shown = Parameters<PlanValidator['checkEdited']>[3];

/** The minute the first delivered fuel runs out; Infinity when none does in the 7 days. */
function runsOutAt(station: RoutingStation, stop: PlannedStop): number {
  const delivered = new Set(stop.quantities.filter((q) => q.litres > 0).map((q) => q.fuelTypeId));
  return Math.min(
    ...station.fuels
      .filter((f) => delivered.has(f.fuelTypeId) && f.hoursToStockout !== null)
      .map((f) => f.hoursToStockout! * 60),
  );
}

/** Eq. 31: the stops reached after their stockout, that the optimal plan reached before it. */
export function stockouts(v: View, optimal: RoutingResult): RuleRisk[] {
  const before = new Map(
    optimal.routes.flatMap((r) => r.stops.map((s) => [s.stationId, s.arrivalMin] as const)),
  );
  return v.result.routes
    .flatMap((r) => r.stops)
    .filter((stop) => {
      const station = v.stations.get(stop.stationId);
      if (!station) return false;
      const dry = runsOutAt(station, stop);
      return stop.arrivalMin > dry && !((before.get(stop.stationId) ?? 0) > dry);
    })
    .map(({ stationId }) => ({ type: 'RISK-02', stationId }));
}

const keyOf = (risk: RuleRisk) =>
  risk.type === 'RISK-01'
    ? `RISK-01 ${risk.trip.tankerId} trip ${risk.trip.tripNo}`
    : `${risk.type} ${risk.stationId}`;

const breaksRule = (risk: Shown[number]): risk is RuleRisk =>
  risk.type === 'RISK-01' || risk.type === 'RISK-02' || risk.type === 'RISK-03';

/** FR-62, both ways: a broken rule that is not shown, a risk shown without its broken rule or shown twice. */
export function wrongRisks(broken: readonly RuleRisk[], risks: Shown): Violation[] {
  const expected = new Set(broken.map(keyOf));
  const shown = risks.filter(breaksRule).map(keyOf);
  return [
    ...[...expected]
      .filter((key) => !shown.includes(key))
      .map((key): Violation => ({ rule: 'FR-62', detail: `${key} is not shown` })),
    ...shown
      .filter((key, i) => !expected.has(key) || shown.indexOf(key) !== i)
      .map((key): Violation => ({ rule: 'FR-62', detail: `${key} is shown without its cause` })),
  ];
}

const tripKeys = ({ routes }: RoutingResult) => routes.map((r) => `${r.tankerId} trip ${r.tripNo}`);

/** An edit moves stops between the trips of the plan: it adds none and removes none, emptied ones included. */
export function changedTrips(v: View, optimal: RoutingResult): Violation[] {
  const [before, after] = [tripKeys(optimal).join(', '), tripKeys(v.result).join(', ')];
  return before === after ? [] : [{ rule: 'BR-23', detail: `trips ${after}, not ${before}` }];
}

/** The requested litres kept with each delivery are those of the problem. */
export function wrongRequests(v: View): Violation[] {
  return v.result.routes
    .flatMap((r) => r.stops.flatMap((s) => s.quantities.map((q) => ({ ...q, id: s.stationId }))))
    .filter(({ id, fuelTypeId, requestedL }) => {
      const fuels = v.stations.get(id)?.fuels ?? [];
      return fuels.find((f) => f.fuelTypeId === fuelTypeId)?.requestedL !== requestedL;
    })
    .map(({ id, fuelTypeId }) => ({ rule: 'QTY', detail: `${id} ${fuelTypeId}: another request` }));
}

/** The dollars that are stored and shown are those of the checked thousandths and cents (AC-16). */
export function wrongCosts({ result }: View): Violation[] {
  return [...result.routes.map((r) => r.cost), result.cost]
    .filter((c) => c !== null && (c.storedUsd !== c.milli / 1000 || c.shownUsd !== c.cents / 100))
    .map((c) => ({ rule: 'AC-16', detail: `cost of ${c!.milli} thousandths written differently` }));
}
