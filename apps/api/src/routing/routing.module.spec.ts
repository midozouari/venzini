import { describe, expect, it } from 'vitest';
import { kitProblem, oneDepot } from '../testing/routing-kit';
import { HardRulePlanValidator } from './engine/validator/plan-validator';
import { createPlanner } from './plan-engine';
import { RoutingModule } from './routing.module';
import { PLAN_VALIDATOR } from './routing.tokens';

describe('RoutingModule', () => {
  it('binds PLAN_VALIDATOR to the hard-rule validator and exports it', () => {
    // Read from the module's metadata: since P6-T5 building the module needs the database (DataModule).
    const providers = Reflect.getMetadata('providers', RoutingModule) as unknown[];
    expect(providers).toContainEqual({ provide: PLAN_VALIDATOR, useClass: HardRulePlanValidator });
    expect(Reflect.getMetadata('exports', RoutingModule)).toContain(PLAN_VALIDATOR);
  });
});

describe('createPlanner, the planner of every plan', () => {
  it('has every feasibility rule', () => {
    // A station that only fits by breaking its window stays unserved.
    const problem = kitProblem(
      oneDepot([
        { id: 'S1', x: 100, y: 0, fuels: [{ fuel: 'P95', litres: 1000 }], close: 5 * 60 + 30 },
      ]),
    );
    const outcome = createPlanner().solve(problem);
    expect(outcome.kind === 'plan' && outcome.result.unserved.map((u) => u.reason.code)).toEqual([
      'window',
    ]);
  });
});
