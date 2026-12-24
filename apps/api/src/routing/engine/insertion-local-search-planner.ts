// InsertionLocalSearchPlanner (SDD module table; ALG-04, SDD 5.9.4; AIC-03). Build 1 (P6-T1 to P6-T3): the
// preflight, the pairs, the allocation and the cheapest-insertion construction, then the completed routes
// and their cost. The local search (2-opt, relocate, retries of unserved stations, evaluation budget and
// time limit) comes in Build 2 (P6-T4); it will only ever improve a complete plan, so construction always
// runs to the end (point g).
//
// Pure (SDD Appendix B, ADR-02): no NestJS, Prisma, clock, environment or random source.
import type { CostCalculator } from '../../cost/engine/cost-calculator';
import { allocate, StockLedger } from './allocation';
import { Construction } from './construction';
import { Network } from './network';
import { planResult } from './plan-result';
import { missingResources, pairTankers } from './preflight';
import { FEASIBILITY_CHECKS, type FeasibilityCheck, type RoutePlanner } from './route-planner';
import type { FallbackFuel, PlanOutcome, RoutingProblem, UnservedFuel } from './routing-types';

export interface PlannerOptions {
  /**
   * TESTS ONLY: rules switched off to prove that the PlanValidator catches each of them. The default is
   * every rule, and RoutingModule never passes this option.
   */
  withoutChecks?: readonly FeasibilityCheck[];
}

export class InsertionLocalSearchPlanner implements RoutePlanner {
  private readonly checks: ReadonlySet<FeasibilityCheck>;

  constructor(
    private readonly cost: CostCalculator,
    options: PlannerOptions = {},
  ) {
    const off = new Set(options.withoutChecks ?? []);
    this.checks = new Set(FEASIBILITY_CHECKS.filter((c) => !off.has(c)));
  }

  solve(problem: RoutingProblem): PlanOutcome {
    const net = new Network(problem);
    const pairing = pairTankers(net);
    const missing = missingResources(net, pairing);
    if (missing.length > 0) return { kind: 'missing', missing };

    const ledger = new StockLedger(net, this.checks.has('stock'));
    const construction = new Construction(net, pairing, this.checks);
    const ctx = {
      net,
      ledger,
      pairing,
      rules: {
        closestWarehouse: this.checks.has('closest_warehouse'),
        homeWarehouse: this.checks.has('home_warehouse'),
      },
    };
    const unserved: UnservedFuel[] = [];
    const fallbacks: FallbackFuel[] = [];
    // One loop in global priority order: the stock a station takes depends on the stations before it.
    for (const station of net.stations) {
      const requested = station.fuels.filter((f) => f.requestedL > 0);
      if (!net.hasDistances(station.stationId)) {
        unserved.push(
          ...requested.map((f) => ({
            stationId: station.stationId,
            fuelTypeId: f.fuelTypeId,
            reason: { code: 'no_distance' as const },
          })),
        );
        continue;
      }
      const outcome = allocate(ctx, station);
      unserved.push(...outcome.unserved);
      const a = outcome.allocation;
      if (!a) continue;
      const litres = a.quantities.reduce((s, q) => s + q.litres, 0);
      const placed = construction.insert(a.warehouseId, {
        stationId: station.stationId,
        litres,
        quantities: a.quantities,
      });
      if (placed.ok) {
        ledger.take(a.warehouseId, a.quantities);
        fallbacks.push(...a.fallbacks);
      } else {
        // Point b: the stock was never taken, so the next stations can use it.
        unserved.push(
          ...a.quantities.map((q) => ({
            stationId: station.stationId,
            fuelTypeId: q.fuelTypeId,
            reason: placed.reason,
          })),
        );
      }
    }
    return {
      kind: 'plan',
      result: planResult(net, this.cost, construction, {
        unserved,
        fallbacks,
        unpaired: pairing.unpaired,
      }),
    };
  }
}
