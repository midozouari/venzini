// TC-AI-03 (SRS 16.3, SDD 8.3; AIC-03, AC-09): 100 generated plans across SC-01 to SC-04 and random seeds,
// 0 violations of the hard rules found by the independent PlanValidator, for the construction alone (P6-T3) and
// for the final plan of the local search (P6-T4), which is never worse on Equation 23. If a violation
// appears, the planner is fixed: the validator and the generated cases are never changed to make it pass.
//
// The variants come from sample-data's seeded streams (rngFor('tc-ai-03', scenario, i)); a variant that
// stops with ERR-PLAN-01 (all drivers or tankers drawn unavailable) is not a plan and is counted apart.
import type { Scenario } from '@venzini/sample-data/dataset';
import { beforeAll, describe, expect, it } from 'vitest';
import { Alg05CostCalculator } from '../../src/cost/engine/cost-calculator';
import { InsertionLocalSearchPlanner } from '../../src/routing/engine/insertion-local-search-planner';
import { HardRulePlanValidator } from '../../src/routing/engine/validator/plan-validator';
import type { PlanOutcome, RoutingProblem } from '../../src/routing/engine/routing-types';
import {
  PLANS,
  problemOf,
  type RawInstance,
  rawInstance,
  runTcAi03,
  SCENARIOS,
} from './routing-instances';

const planner = new InsertionLocalSearchPlanner(new Alg05CostCalculator());
const validator = new HardRulePlanValidator();

const raws = new Map<Scenario, RawInstance>();
const base = new Map<
  Scenario | 'SC-03a' | 'SC-03b',
  { problem: RoutingProblem; outcome: PlanOutcome }
>();

beforeAll(() => {
  for (const sc of SCENARIOS) raws.set(sc, rawInstance(sc));
  for (const sc of [...SCENARIOS, 'SC-03a', 'SC-03b'] as const) {
    const problem = problemOf(raws.get(sc as Scenario) ?? rawInstance(sc));
    base.set(sc, { problem, outcome: planner.solve(problem) });
  }
});

describe('TC-AI-03: 0 violations over 100 generated plans, construction and local search', () => {
  it('finds no violation in 100 plans, none worse than its construction (Eq. 23)', () => {
    const summary = runTcAi03(raws);
    expect(summary.plans).toBe(PLANS);
    expect(summary.violations).toEqual([]);
    expect(summary.worse).toBe(0);
    // Near the recorded results (docs/ai-evaluation.md): 96 better, 1,281 served, 309 stockouts (409 before).
    expect(summary.better).toBeGreaterThanOrEqual(90);
    expect(summary.served).toBeGreaterThanOrEqual(1270);
    expect(summary.stockouts).toBeLessThanOrEqual(320);
  }, 300_000); // 100 full searches: about 8 s, 45 s with coverage, more on CI

  it.each(SCENARIOS)('the %s plan itself has no violation', (sc) => {
    const { problem, outcome } = base.get(sc)!;
    expect(outcome.kind).toBe('plan');
    if (outcome.kind === 'plan') expect(validator.check(problem, outcome.result)).toEqual([]);
  });

  it.each(SCENARIOS)(
    'the %s search ends by itself: under 200,000 evaluations, no time limit',
    (sc) => {
      const { outcome } = base.get(sc)!;
      if (outcome.kind !== 'plan') throw new Error('expected a plan');
      expect(outcome.result.stats.evaluations).toBeLessThan(200_000);
      expect(outcome.result.stats.timeLimited).toBe(false);
    },
  );
});

describe('SC-03 (AC-09, FR-39): a missing critical resource', () => {
  it('SC-03a (no driver) and SC-03b (no tanker) stop with ERR-PLAN-01 naming it', () => {
    expect(base.get('SC-03a')!.outcome).toEqual({ kind: 'missing', missing: ['drivers'] });
    expect(base.get('SC-03b')!.outcome).toEqual({ kind: 'missing', missing: ['tankers'] });
  });

  it('SC-03c (no stock at WH-SUD) gives a plan: its stations come from the next warehouse (FR-34)', () => {
    const { outcome } = base.get('SC-03c')!;
    if (outcome.kind !== 'plan') throw new Error('SC-03c must give a plan');
    expect(outcome.result.routes.some((r) => r.warehouseId === 'WH-SUD')).toBe(false);
    expect(outcome.result.fallbacks.length).toBeGreaterThan(0);
    expect(outcome.result.fallbacks.every((f) => f.nearestWarehouseId === 'WH-SUD')).toBe(true);
  });
});
