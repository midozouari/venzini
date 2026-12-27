// PlanValidator (SDD module table, ALG-04 step 10; FR-29, FR-31 to FR-36, FR-78, AC-16, AIC-03). The fail-safe
// check of every generated plan: a plan with any violation is withheld (ERR-SYS-02).
//
// Independent on purpose: the files of this folder import only the shared types and each other. They never call
// the planner's code (network, allocation, compartments, construction, time estimator, cost calculator); they
// recompute times, loads, distances, stock, the closest warehouse and the costs themselves, from the problem
// alone. A test checks the imports (plan-validator.spec.ts).
import type { RoutingProblem, RoutingResult } from '../routing-types';
import { stockouts, wrongCosts, wrongRequests, wrongRisks, changedTrips } from './edited';
import { checkPairs, checkOneStop, checkComplete, checkFixed } from './coverage';
import { checkTotals } from './costs';
import { checkQuantities, checkLoad } from './loads';
import { checkStock, checkClosest, checkSafety, checkFallbacks, checkNoStock } from './stock';
import { checkTimes, checkTrips } from './times';
import type { Violation, PlanValidator, Report } from './violation';
import { View } from './view';

/** Every rule, on one plan. */
function brokenRules(v: View): Violation[] {
  const violations: Violation[] = [];
  const report: Report = (rule, detail, risk) =>
    violations.push(risk ? { rule, detail, risk } : { rule, detail });
  checkQuantities(v, report);
  for (const r of v.result.routes) {
    checkLoad(v, r, report);
    checkTimes(v, r, report);
  }
  checkPairs(v, report);
  checkTrips(v, report);
  checkOneStop(v, report);
  checkStock(v, report);
  checkClosest(v, report);
  checkSafety(v, report);
  checkComplete(v, report);
  checkFixed(v, report);
  checkFallbacks(v, report);
  checkNoStock(v, report);
  checkTotals(v, report);
  return violations;
}

export class HardRulePlanValidator implements PlanValidator {
  check(problem: RoutingProblem, result: RoutingResult): Violation[] {
    return brokenRules(new View(problem, result));
  }

  checkEdited(...[problem, optimal, edited, risks]: Parameters<PlanValidator['checkEdited']>) {
    const v = new View(problem, edited, true);
    const broken = brokenRules(v);
    return [
      ...broken.filter((b) => !b.risk),
      ...changedTrips(v, optimal),
      ...wrongRequests(v),
      ...wrongCosts(v),
      ...wrongRisks([...broken.flatMap((b) => b.risk ?? []), ...stockouts(v, optimal)], risks),
    ];
  }
}
