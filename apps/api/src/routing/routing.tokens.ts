/**
 * Injection tokens of MOD-ROUTE (SDD 5.9.4): other modules inject the tokens, never an engine class, so the
 * planner or the validator is swapped in RoutingModule alone.
 */
export const ROUTE_PLANNER = Symbol('ROUTE_PLANNER');
export const PLAN_VALIDATOR = Symbol('PLAN_VALIDATOR');
