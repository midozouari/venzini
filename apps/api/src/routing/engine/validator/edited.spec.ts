// P7 Build 1: checkEdited on one overloaded, late plan (white box). Every edit of the scenarios is checked in
// test/ai/edited-plans.spec.ts; here, the cases they do not have.
import { describe, expect, it } from 'vitest';
import { planOf } from '../../../testing/plan-kit';
import { kitProblem, oneDepot } from '../../../testing/routing-kit';
import type { RoutingProblem, RoutingResult } from '../routing-types';
import { HardRulePlanValidator } from './plan-validator';
import type { PlanValidator } from './violation';

type Risks = Parameters<PlanValidator['checkEdited']>[3];
const validator = new HardRulePlanValidator();
const trip = { tankerId: 'T1', tripNo: 1 as const };
const deliveries = (sizes: number[]) =>
  kitProblem(
    oneDepot(
      [
        { id: 'A', x: 5, y: 0, fuels: [{ fuel: 'P95', litres: 4000 }] },
        { id: 'B', x: 9, y: 0, fuels: [{ fuel: 'DIESEL', litres: 3000 }] },
      ],
      { tankers: [{ id: 'T1', home: 'W1', sizes }] },
    ),
  );
const planned = (p: RoutingProblem) => planOf(p, { T1: [['A', 'B'], []] });
const check = (p: RoutingProblem, r: RoutingResult, risks: Risks, optimal = r) =>
  validator.checkEdited(p, optimal, r, risks).map((v) => `${v.rule} ${v.detail}`);

describe('checkEdited: the load of a trip', () => {
  it('two fuels in one compartment is an overload, although the total fits', () => {
    const p = deliveries([10_000]);
    expect(check(p, planned(p), [{ type: 'RISK-01', trip }])).toEqual([]);
    expect(check(p, planned(p), [])).toEqual(['FR-62 RISK-01 T1 trip 1 is not shown']);
  });

  it('an overfilled compartment is a wrong plan when the load fits, whatever the risks say', () => {
    const p = deliveries([5000, 5000, 5000]);
    const r = structuredClone(planned(p));
    const used = r.routes[0]!.compartments.find((c) => c.litres > 0) as { litres: number };
    used.litres = 5001;
    expect(check(p, r, [{ type: 'RISK-01', trip }]).some((v) => v.startsWith('BR-31'))).toBe(true);
  });
});

describe('checkEdited: against the optimal plan', () => {
  const p = deliveries([5000, 5000]);
  const r = planned(p);

  it('accepts the plan itself, and ignores the risks that break no rule', () => {
    expect(check(p, r, [{ type: 'RISK-04' }, { type: 'RISK-07' }])).toEqual([]);
  });

  it('refuses a trip that the optimal plan does not have, or one that disappeared', () => {
    expect(check(p, { ...r, routes: [] }, [], r)).toContain('BR-23 trips , not T1 trip 1');
  });

  it('refuses an arrival before the opening: the tanker would wait, so no edit gives it', () => {
    const early = structuredClone(p);
    (early.stations[0] as { windowOpenMin: number }).windowOpenMin = 400;
    expect(check(early, r, []).some((v) => v.startsWith('BR-07'))).toBe(true);
  });

  it('a stop already late in the optimal plan is no risk of the edit (Eq. 31)', () => {
    const dry = structuredClone(p);
    (dry.stations[0]!.fuels[0] as { hoursToStockout: number }).hoursToStockout = -3;
    expect(check(dry, r, [])).toEqual([]);
    expect(check(dry, r, [{ type: 'RISK-02', stationId: 'A' }])).toEqual([
      'FR-62 RISK-02 A is shown without its cause',
    ]);
  });
});
