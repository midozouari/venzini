// CostCalculator (MOD-COST, ALG-05, SDD 5.9.5; FR-40 to FR-43, BR-16, BR-25, AC-16). Bound with the token
// COST_CALCULATOR (cost.tokens.ts) to Alg05CostCalculator in CostModule.
//
// Pure (SDD Appendix B, ADR-02): no NestJS, Prisma, clock, environment or random source
// (engine-purity.spec.ts).
//
// Exact arithmetic: km in hundredths, consumption in thousandths of a litre per km (TBL-08 decimal(6,3)) and
// the price in ten-thousandths of a dollar per litre (TBL-26 decimal(12,4)) are whole numbers, so their
// product is an exact whole number of 10⁻⁹ dollars, kept in a BigInt. Rounding is half-even (SDD 5.9.5):
// - a route cost is stored with 3 decimals (route.cost_usd) and shown with 2;
// - the stored plan total is the sum of the stored route costs (plan.total_cost_usd, 3 decimals);
// - the shown plan total is the sum of the SHOWN route costs, so the planner's total always equals the sum
//   of the route costs it shows, to the cent (AC-16, FR-42). Rounding the stored total would not: two
//   routes of $1.005 show $1.00 each, while $2.010 rounds to $2.01 (docs/sdd-deviations.md, P6-T3).

/** A route or plan cost: stored (3 decimals) and shown (2 decimals), with their whole-number units. */
export interface Cost {
  /** Thousandths of a dollar (stored value × 1000). */
  milli: number;
  /** Cents (shown value × 100). */
  cents: number;
  /** The stored value in dollars, 3 decimals (route.cost_usd, plan.total_cost_usd). */
  storedUsd: number;
  /** The shown value in dollars, 2 decimals (PlanView totals.cost_usd). */
  shownUsd: number;
}

/** FR-43, Eq. 28 and 29: edited against optimal, on the shown totals so the panel adds up to the cent. */
export interface CostComparison {
  optimalUsd: number;
  editedUsd: number;
  /** Eq. 28: edited − optimal, in dollars with 2 decimals; positive = more expensive. */
  diffUsd: number;
  /** Eq. 29: diff ÷ optimal × 100, one decimal, half-even; null when the optimal plan costs $0. */
  diffPct: number | null;
}

export interface CostCalculator {
  /**
   * Eq. 26 (BR-16, BR-25): km (return leg included) × the tanker's consumption × the fuel price. Null when
   * the consumption or the price is missing (ERR-DATA-03: the cost is left empty, the plan is flagged).
   */
  routeCost(
    kmHundredths: number,
    consumptionLPerKm: number | null,
    priceUsdPerL: number | null,
  ): Cost | null;
  /** Eq. 27 (FR-42): the sum of the route costs; null when any route cost is missing (ERR-DATA-03). */
  planCost(routeCosts: readonly (Cost | null)[]): Cost | null;
  /** Eq. 28 and 29 (FR-43). */
  compare(optimal: Cost, edited: Cost): CostComparison;
}

/** n ÷ d rounded half-even to a whole number (d > 0). */
export function divideHalfEven(n: bigint, d: bigint): bigint {
  const negative = n < 0n;
  const abs = negative ? -n : n;
  let q = abs / d;
  const twice = (abs % d) * 2n;
  if (twice > d || (twice === d && q % 2n === 1n)) q += 1n;
  return negative ? -q : q;
}

/**
 * Eq. 29 and 34: how much `to` is above `from` (whole numbers of the same unit), in percent with one decimal,
 * half-even; null when `from` is 0.
 */
export function changePct(from: number, to: number): number | null {
  if (from === 0) return null;
  // diff ÷ from × 100 in tenths of a percent: diff × 1000 ÷ from.
  return Number(divideHalfEven(BigInt(to - from) * 1000n, BigInt(from))) / 10;
}

/** A decimal value as a whole number of 10⁻ᵈ units (inputs carry at most d decimals). */
const scaled = (value: number, decimals: number) => BigInt(Math.round(value * 10 ** decimals));

/**
 * The exact cost of a hundredth of a km, before any rounding: 10⁻² km × 10⁻³ L/km × 10⁻⁴ $/L, a whole number
 * of 10⁻⁹ dollars. Eq. 26 rounds it per route; the routing objective (Eq. 23, key 3) uses it as it is.
 */
export const nanoPerHundredthKm = (consumptionLPerKm: number, priceUsdPerL: number): bigint =>
  scaled(consumptionLPerKm, 3) * scaled(priceUsdPerL, 4);

const fromMilli = (milli: number): Cost => {
  const cents = Number(divideHalfEven(BigInt(milli), 10n));
  return { milli, cents, storedUsd: milli / 1000, shownUsd: cents / 100 };
};

/** The cost behind a stored value (route.cost_usd or plan.total_cost_usd, 3 decimals): Eq. 26 read back. */
export const costFromStored = (storedUsd: number): Cost => fromMilli(Math.round(storedUsd * 1000));

/** Stored with every plan (plan.model_versions, TBL-18): raise it when a change can give another cost. */
export const ALG05_VERSION = 'alg05-1.0.0';

export class Alg05CostCalculator implements CostCalculator {
  routeCost(
    kmHundredths: number,
    consumptionLPerKm: number | null,
    priceUsdPerL: number | null,
  ): Cost | null {
    if (consumptionLPerKm === null || priceUsdPerL === null) return null;
    // 10⁻⁹ $ ÷ 10⁶ → thousandths of a dollar.
    const nano = BigInt(kmHundredths) * nanoPerHundredthKm(consumptionLPerKm, priceUsdPerL);
    return fromMilli(Number(divideHalfEven(nano, 1_000_000n)));
  }

  planCost(routeCosts: readonly (Cost | null)[]): Cost | null {
    if (routeCosts.includes(null)) return null;
    const costs = routeCosts as readonly Cost[];
    const milli = costs.reduce((a, c) => a + c.milli, 0);
    const cents = costs.reduce((a, c) => a + c.cents, 0);
    return { milli, cents, storedUsd: milli / 1000, shownUsd: cents / 100 };
  }

  compare(optimal: Cost, edited: Cost): CostComparison {
    const diffCents = edited.cents - optimal.cents;
    return {
      optimalUsd: optimal.shownUsd,
      editedUsd: edited.shownUsd,
      diffUsd: diffCents / 100,
      diffPct: changePct(optimal.cents, edited.cents),
    };
  }
}
