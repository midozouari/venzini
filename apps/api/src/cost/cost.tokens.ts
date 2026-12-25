/**
 * Injection token of the CostCalculator (MOD-COST, ALG-05, SDD 5.9.5): other modules inject the token, never
 * a calculator class. The plans do not use it: their cost model is chosen in routing/plan-engine.ts, because
 * they are made in a worker thread. Swap both together.
 */
export const COST_CALCULATOR = Symbol('COST_CALCULATOR');
