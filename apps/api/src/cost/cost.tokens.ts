/**
 * Injection token of the CostCalculator (MOD-COST, ALG-05, SDD 5.9.5): other modules inject the token, never
 * a calculator class, so the cost model is swapped in CostModule alone.
 */
export const COST_CALCULATOR = Symbol('COST_CALCULATOR');
