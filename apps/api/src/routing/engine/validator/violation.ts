// What the PlanValidator reports: the broken rule and where.
import type { RoutingProblem, RoutingResult, TripRef } from '../routing-types';

export type ViolationRule =
  | 'BR-04' // free storage
  | 'BR-05' // safety stock when resources allow
  | 'BR-06' // tanker capacity
  | 'BR-07' // delivery window
  | 'BR-08' // warehouse stock
  | 'BR-17' // closest warehouse with stock of the deciding fuel
  | 'BR-18' // home warehouse and its driver
  | 'BR-23' // trips and depot hours
  | 'BR-24' // one stop per station
  | 'BR-25' // closed route, return leg counted
  | 'BR-31' // compartments
  | 'FR-35' // tanker-driver pairs
  | 'FR-38' // a "no stock" reason is true
  | 'FR-78' // estimated times
  | 'AC-16' // totals and costs
  | 'FIXED' // litres set by the manager: exactly those, or 0 with its reason (FR-59)
  | 'QTY' // quantities: requested fuels, whole 100 L, above 0
  | 'COMPLETE' // every requested fuel delivered or listed unserved
  | 'FR-62' // an edited plan shows exactly the risks of its broken rules
  | 'TPL-FB-01'; // a fallback is listed only when the nearest warehouse has none left

/**
 * A broken rule that an edit may cause, as the risk that must show it: RISK-01 for the load of a trip (BR-06,
 * BR-31 "does not fit"), RISK-02 for a stop after its stockout, RISK-03 for a stop after its window (BR-07).
 */
export type RuleRisk =
  { type: 'RISK-01'; trip: TripRef } | { type: 'RISK-02' | 'RISK-03'; stationId: string };

export interface Violation {
  rule: ViolationRule;
  detail: string;
  /** Set when an edit may break the rule; without it, no plan may. */
  risk?: RuleRisk;
}

export interface PlanValidator {
  /** A new plan: every rule holds. */
  check(problem: RoutingProblem, result: RoutingResult): Violation[];
  /**
   * An edited plan (P7): the rules an edit may break are broken exactly where `risks` says so, both ways, and
   * every other rule holds. `risks` are those shown to the manager; RISK-04 to RISK-07 compare two plans and
   * break no rule, so they are not checked here.
   */
  checkEdited(
    problem: RoutingProblem,
    optimal: RoutingResult,
    edited: RoutingResult,
    risks: readonly (RuleRisk | { type: 'RISK-04' | 'RISK-05' | 'RISK-06' | 'RISK-07' })[],
  ): Violation[];
}

export type Report = (rule: ViolationRule, detail: string, risk?: RuleRisk) => void;
