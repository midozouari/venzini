// P7 Build 3 (docs/phase-7-plan.md, points c and d) on SC-01 to SC-04: the engine is a heuristic, so it could refuse
// litres although a plan exists (risk 2). Every stop is set to its own maximum (ALG-07), one at a time: none may be
// refused, and the PlanValidator proves the litres. Then three rejections in a row, and the approvals one keeps.
import { describe, expect, it } from 'vitest';
import { quantityLimit } from '../../src/edit/engine/quantity-limit';
import type { RoutingProblem, RoutingResult } from '../../src/routing/engine/routing-types';
import { HardRulePlanValidator } from '../../src/routing/engine/validator/plan-validator';
import { createPlanner } from '../../src/routing/plan-engine';
import type { NewPlan } from '../../src/routing/plan-rows';
import { keepApprovals } from '../../src/routing/plan-write';
import { rowsOf } from './plan-rows-kit';
import { problemOf, rawInstance, SCENARIOS } from './routing-instances';

const validator = new HardRulePlanValidator();

function solve(problem: RoutingProblem): RoutingResult {
  const outcome = createPlanner().solve(problem);
  if (outcome.kind !== 'plan') throw new Error('expected a plan');
  return outcome.result;
}
const withFixed = (p: RoutingProblem, stationId: string, fuel: string, fixedL: number) => ({
  ...p,
  stations: p.stations.map((s) =>
    s.stationId === stationId
      ? { ...s, fuels: s.fuels.map((f) => (f.fuelTypeId === fuel ? { ...f, fixedL } : f)) }
      : s,
  ),
});
const without = (p: RoutingProblem, ids: readonly string[]) => ({
  ...p,
  stations: p.stations.filter((s) => !ids.includes(s.stationId)),
});
const servedBy = (r: RoutingResult) => r.routes.flatMap((x) => x.stops.map((s) => s.stationId));

describe.each(SCENARIOS)('%s', (scenario) => {
  const problem = problemOf(rawInstance(scenario));
  const plan = solve(problem);

  it('every delivery at its own maximum: none refused, exactly its litres, no rule broken', () => {
    const refused: string[] = [];
    let tried = 0;
    for (const { stationId, quantities } of plan.routes.flatMap((r) => r.stops))
      for (const { fuelTypeId } of quantities) {
        const { maxL } = quantityLimit(problem, plan, stationId, fuelTypeId);
        const fixed = withFixed(problem, stationId, fuelTypeId, maxL!);
        const violations = validator.check(fixed, solve(fixed));
        tried++;
        if (violations.length > 0)
          refused.push(`${stationId} ${fuelTypeId} ${maxL} L: ${violations[0]!.detail}`);
      }
    expect(tried).toBeGreaterThanOrEqual(20);
    expect(refused).toEqual([]);
  }, 300_000); // about 9 s, more with coverage and on CI

  it('three rejections in a row: no rejected station comes back, no rule broken', () => {
    const gone: string[] = [];
    let now = plan;
    for (let i = 0; i < 3; i++) {
      gone.push(servedBy(now)[i]!);
      const left = without(problem, gone);
      now = solve(left);
      expect(validator.check(left, now)).toEqual([]);
      expect(servedBy(now).filter((id) => gone.includes(id))).toEqual([]);
    }
  }, 60_000);

  it('one rejection with every other delivery approved: some approvals are kept, never a changed one', () => {
    const rows = rowsOf(problem, plan);
    const approved: NewPlan = {
      ...rows,
      routes: rows.routes.map((r) => ({
        ...r,
        stops: r.stops.map((s) => ({
          ...s,
          decision_status: 'approved' as const,
          decided_at: new Date('2026-11-02T06:30:00Z'),
        })),
      })),
    };
    const [first] = servedBy(plan);
    const left = without(problem, [first!]);
    const next = keepApprovals(approved, rowsOf(left, solve(left)));
    const placesOf = (p: NewPlan) =>
      p.routes.flatMap((r) =>
        r.stops.map((s) => ({
          status: s.decision_status,
          place: JSON.stringify([r.tanker_id, s.station_id, s.est_arrival, s.quantities]),
        })),
      );
    const before = new Set(placesOf(approved).map((s) => s.place));
    const kept = placesOf(next).filter((s) => s.status === 'approved');
    // Reported, not tuned (docs/phase-7-plan.md, risk 1).
    expect(kept.length).toBeGreaterThan(0);
    for (const s of placesOf(next)) expect(s.status === 'approved').toBe(before.has(s.place));
  }, 60_000);
});
