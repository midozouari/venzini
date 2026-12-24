// RoutePlanner (MOD-ROUTE, ALG-04, SDD 5.9.4 and the module table): builds the day's delivery plan from the
// ranked stations and the day's resources. Bound with the token ROUTE_PLANNER (routing.tokens.ts) to
// InsertionLocalSearchPlanner in RoutingModule. Pure and synchronous: the plan service runs it outside any
// database transaction (backlog P4-T3) and, later, in a worker thread (SDD 5.10.2).
import type { PlanOutcome, RoutingProblem } from './routing-types';

/** The stop rules of the local search (SDD 5.9.4, NFR-19). They never stop the construction. */
export interface SolveOptions {
  /** Seed of the random order of the moves (default 42, ROUTING_SEED). */
  seed?: number;
  /** Most candidates checked, those of the construction included (default 200,000, ROUTING_MAX_EVALS). */
  maxEvals?: number;
  /** Asked every 1,000 evaluations of the search: true stops it (default: never). The engine has no clock. */
  shouldStop?: () => boolean;
}

export const DEFAULT_SEED = 42;
export const DEFAULT_MAX_EVALS = 200_000;

export interface RoutePlanner {
  /** ERR-PLAN-01 with the missing resources (FR-39), or a complete plan (FR-37, FR-38). */
  solve(problem: RoutingProblem, options?: SolveOptions): PlanOutcome;
}

/** The feasibility rules the construction and the local search apply (SDD 5.9.4). */
export const FEASIBILITY_CHECKS = [
  'capacity', // BR-06: total load ≤ the tanker's capacity
  'compartments', // BR-31: each fuel in compartments of its own, none above its size
  'window', // BR-07, Eq. 20: arrival ≤ window close
  'depot_close', // BR-23, Eq. 22: a second trip is back by 22:00
  'reload', // BR-23, Eq. 22: a second trip leaves at least 30 minutes after the first returns
  'trip2_recheck', // a change to a first trip rechecks the tanker's second trip
  'stock', // BR-08, Eq. 19: never more than the warehouse's remaining stock
  'closest_warehouse', // BR-17, Eq. 18: the closest warehouse with stock of the deciding fuel
  'home_warehouse', // BR-18, BR-19: a station goes only on a tanker of its warehouse
] as const;
export type FeasibilityCheck = (typeof FEASIBILITY_CHECKS)[number];
