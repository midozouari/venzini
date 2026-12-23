/**
 * Injection token of the RiskScorer (MOD-RISK, SDD 5.9.3): other modules inject the token, never a scorer
 * class, so a scorer is swapped in RiskModule alone.
 */
export const RISK_SCORER = Symbol('RISK_SCORER');
