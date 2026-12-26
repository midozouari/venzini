// Tests that must fail when a constraint is removed on purpose (P6-T3). For each feasibility rule, an
// instance where that rule binds: the full planner gives a valid plan; the same planner built without that
// one rule (a test-only option) gives a plan the PlanValidator rejects for exactly that rule. This proves
// both that the instance binds and that the independent validator catches the rule.
import { describe, expect, it } from 'vitest';
import { Alg05CostCalculator } from '../../cost/engine/cost-calculator';
import { type KitProblem, type KitStation, kitProblem, oneDepot } from '../../testing/routing-kit';
import { InsertionLocalSearchPlanner } from './insertion-local-search-planner';
import { HardRulePlanValidator } from './validator/plan-validator';
import type { ViolationRule } from './validator/violation';
import { FEASIBILITY_CHECKS, type FeasibilityCheck } from './route-planner';

const st = (
  id: string,
  x: number,
  y: number,
  litres: number,
  extra: Partial<KitStation> = {},
): KitStation => ({
  id,
  x,
  y,
  fuels: [{ fuel: 'P95', litres }],
  ...extra,
});
const fuel = (id: string, x: number, f: string): KitStation => ({
  id,
  x,
  y: 0,
  fuels: [{ fuel: f, litres: 3000 }],
});
const single = (stations: KitStation[]): KitProblem =>
  oneDepot(stations, { tankers: [{ id: 'T1', home: 'W1', sizes: [10_000] }] });

const twoDepots = (stations: KitStation[], w1x: number, tankerW1: number[]): KitProblem => ({
  warehouses: [
    { id: 'W1', x: w1x, y: 0, stock: { P95: 50_000 } },
    { id: 'W2', x: 30, y: 0, stock: { P95: 50_000 } },
  ],
  stations,
  tankers: [
    { id: 'T1', home: 'W1', sizes: tankerW1 },
    { id: 'T2', home: 'W2', sizes: [10_000, 10_000] },
  ],
  drivers: { D1: 'W1', D2: 'W2' },
});

const cases: [string, FeasibilityCheck[], ViolationRule, KitProblem][] = [
  // A compartment fit implies the total fits, so capacity is removed together with compartments.
  [
    'capacity',
    ['capacity', 'compartments'],
    'BR-06',
    single([st('S1', 5, 0, 8000), st('S2', 6, 0, 5000)]),
  ],
  [
    'compartments',
    ['compartments'],
    'BR-31',
    oneDepot([fuel('S1', 5, 'P95'), fuel('S2', 6, 'DIESEL'), fuel('S3', 7, 'LPG')], {
      warehouses: [{ id: 'W1', x: 0, y: 0, stock: { P95: 9000, DIESEL: 9000, LPG: 9000 } }],
      tankers: [{ id: 'T1', home: 'W1', sizes: [10_000, 10_000] }],
    }),
  ],
  ['window', ['window'], 'BR-07', oneDepot([st('S1', 20, 0, 1000, { close: 315 })])],
  [
    'depot_close',
    ['depot_close'],
    'BR-23',
    single([st('S1', 5, 0, 10_000), st('S2', 500, 0, 1000, { close: 1439 })]),
  ],
  ['reload', ['reload'], 'BR-23', single([st('S1', 5, 0, 8000), st('S2', 6, 0, 5000)])],
  [
    'trip2_recheck',
    ['trip2_recheck'],
    'BR-07',
    single([st('A', 10, 0, 6000), st('B', 0, 10, 6000, { close: 393 }), st('C', 0, -20, 1000)]),
  ],
  [
    'stock',
    ['stock'],
    'BR-08',
    oneDepot([st('S1', 5, 0, 5000), st('S2', 6, 0, 5000)], {
      warehouses: [{ id: 'W1', x: 0, y: 0, stock: { P95: 5000 } }],
    }),
  ],
  // W2 is closer to S1, but W1 has the lower ID: without Eq. 18 the station goes to W1.
  [
    'closest_warehouse',
    ['closest_warehouse'],
    'BR-17',
    twoDepots([st('S1', 28, 0, 1000)], 0, [10_000]),
  ],
  // T1 (W1, closest) is full after S0; without BR-18/19, S1 rides on W2's empty tanker while W1 still has
  // the stock: the validator sees a station served away from its closest warehouse.
  [
    'home_warehouse',
    ['home_warehouse'],
    'BR-17',
    twoDepots([st('S0', 3, 0, 10_000), st('S1', 2, 0, 1000)], 0, [10_000]),
  ],
];

const validator = new HardRulePlanValidator();

function violations(k: KitProblem, without: FeasibilityCheck[] = []): ViolationRule[] {
  const problem = kitProblem(k);
  const outcome = new InsertionLocalSearchPlanner(new Alg05CostCalculator(), {
    withoutChecks: without,
  }).solve(problem);
  if (outcome.kind !== 'plan') throw new Error('expected a plan');
  return [...new Set(validator.check(problem, outcome.result).map((v) => v.rule))];
}

describe('removing one feasibility rule on purpose makes the validator fail', () => {
  it.each(cases)(
    '%s: the full planner is valid, without the rule the validator reports it',
    (_, without, rule, k) => {
      expect(violations(k)).toEqual([]);
      expect(violations(k, without)).toContain(rule);
    },
  );

  it('covers every feasibility rule', () => {
    expect(new Set(cases.flatMap((c) => c[1]))).toEqual(new Set(FEASIBILITY_CHECKS));
  });
});
