// PlanValidator, sums and costs (AC-16, Eq. 26 and 27).
import type { Report } from './violation';
import { sum, type View } from './view';

/** n ÷ d half-even (the validator's own rounding). */
function halfEven(n: bigint, d: bigint): bigint {
  const q = n / d;
  const twice = (n % d) * 2n;
  return twice > d || (twice === d && q % 2n === 1n) ? q + 1n : q;
}

/** AC-16: the plan totals are the sums of the routes. */
function checkSums(v: View, report: Report) {
  const { routes, totals } = v.result;
  const same =
    totals.kmHundredths === sum(routes.map((r) => r.kmHundredths)) &&
    totals.minutes === sum(routes.map((r) => r.minutes)) &&
    totals.litres === sum(routes.map((r) => r.litres));
  if (!same) report('AC-16', 'plan totals are not the sums of the routes');
}

/** Eq. 26 recomputed: thousandths of a dollar, half-even. */
function routeMilli(kmHundredths: number, consumption: number, price: number): number {
  const nano =
    BigInt(kmHundredths) *
    BigInt(Math.round(consumption * 1000)) *
    BigInt(Math.round(price * 10000));
  return Number(halfEven(nano, 1_000_000n));
}

/** Eq. 26 per route; true when a price or a consumption is missing (ERR-DATA-03). */
function checkRouteCosts(v: View, report: Report): boolean {
  const price = v.problem.params.fuelPriceUsdPerL;
  let missing = price === null;
  for (const r of v.result.routes) {
    const label = `${r.tankerId} trip ${r.tripNo}`;
    const consumption = v.tankers.get(r.tankerId)?.consumptionLPerKm ?? null;
    if (consumption === null || price === null) {
      missing = true;
      if (r.cost !== null) report('AC-16', `${label} has a cost without its inputs`);
      continue;
    }
    const milli = routeMilli(r.kmHundredths, consumption, price);
    const cents = Number(halfEven(BigInt(milli), 10n));
    if (r.cost?.milli !== milli || r.cost.cents !== cents)
      report('AC-16', `${label}: cost ≠ km × consumption × price`);
  }
  return missing;
}

/** Eq. 27: stored total = sum of stored route costs, shown total = sum of shown route costs; empty if one is. */
function checkPlanCost(v: View, report: Report) {
  const { routes, cost } = v.result;
  const costs = routes.map((r) => r.cost);
  if (costs.includes(null)) {
    if (cost !== null) report('AC-16', 'plan cost without every route cost');
    return;
  }
  const milli = sum(costs.map((c) => c!.milli));
  const cents = sum(costs.map((c) => c!.cents));
  if (cost?.milli !== milli || cost.cents !== cents)
    report('AC-16', 'plan cost is not the sum of the stored and shown route costs');
}

/** AC-16 and Eq. 26–27: totals are the sums; costs recomputed; ERR-DATA-03 when a value is missing. */
export function checkTotals(v: View, report: Report) {
  checkSums(v, report);
  const missing = checkRouteCosts(v, report);
  if ((v.result.costFlag === 'ERR-DATA-03') !== missing)
    report('AC-16', `ERR-DATA-03 flag is ${String(v.result.costFlag)}`);
  checkPlanCost(v, report);
}
