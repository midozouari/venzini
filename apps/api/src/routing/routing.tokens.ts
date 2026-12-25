/**
 * Injection token of the plan validator (MOD-ROUTE, SDD 5.9.4): other classes inject the token, never the
 * engine class, so it is swapped in RoutingModule alone. The planner has no token: it runs in the worker
 * thread and is chosen in plan-engine.ts.
 */
export const PLAN_VALIDATOR = Symbol('PLAN_VALIDATOR');
