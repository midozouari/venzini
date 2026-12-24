// ALG-03 time to stockout (SDD 5.9.3 Equations 13 and 14): one pure function shared by ForecastModule
// (the tank level factor, TPL-FC-07 and TPL-FC-25) and RiskModule (Alg03RiskScorer, P5-T5).

export interface Stockout {
  /** Hours from the start of day 1 until the tank is empty (Eq. 14). */
  hours: number;
  /** d*: the forecast day, 1 to 7, on which it empties (Eq. 13). */
  day: number;
}

/**
 * Eq. 13: d* = min{d : L(d − 1) ≤ ŷ(d)}, with L(0) the level at the start of day 1 and L(d) = L(d − 1) −
 * ŷ(d): a day whose demand meets or exceeds what is left empties the tank. Eq. 14: hours = 24·(d* − 1) +
 * 24·L(d* − 1) ÷ ŷ(d*). A level of 0 or less is already empty: 0 hours on day 1 (never 0 ÷ 0). Null when
 * the tank lasts every day given (low risk, BR-26).
 */
export function stockout(levelL: number, demandL: readonly number[]): Stockout | null {
  if (demandL.length === 0) return null;
  if (levelL <= 0) return { hours: 0, day: 1 };
  let left = levelL;
  for (let i = 0; i < demandL.length; i++) {
    const demand = demandL[i]!;
    // left > 0 here, so demand ≥ left > 0 and the division is safe.
    if (left <= demand) return { hours: 24 * i + (24 * left) / demand, day: i + 1 };
    left -= demand;
  }
  return null;
}
