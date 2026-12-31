// InsertionLocalSearchPlanner (SDD module table; ALG-04, SDD 5.9.4; AIC-03): the preflight, the pairs, the
// cheapest-insertion construction, the local search (2-opt, relocate, whole trips, exchanges, shakes, retries
// of the stations left without a stop), then the completed routes and their cost. The construction always runs
// to the end; the evaluation budget and shouldStop() only stop the search, so a plan is always complete.
// When litres fixed by the manager (P7) are left out, a second try places their stations first.
//
// Pure (SDD Appendix B, ADR-02): no NestJS, Prisma, clock or environment. The only randomness is the seeded
// order of the moves (contracts/random.ts), so the same input and seed give the same plan (NFR-13).
import type { CostCalculator } from '../../cost/engine/cost-calculator';
import { StockLedger } from './allocation';
import { Construction } from './construction';
import { improve } from './local-search';
import type { MoveKind } from './moves';
import { fixedFuels, Network } from './network';
import { PlanObjective } from './objective';
import { type PlanState, placeStation } from './placement';
import { planResult } from './plan-result';
import { missingResources, type Pairing, pairTankers } from './preflight';
import {
  DEFAULT_MAX_EVALS,
  DEFAULT_SEED,
  FEASIBILITY_CHECKS,
  type FeasibilityCheck,
  type RoutePlanner,
  type SolveOptions,
} from './route-planner';
import type { PlanOutcome, RoutingProblem, RoutingResult, RoutingStation } from './routing-types';

/** Stored with every plan (plan.model_versions, TBL-18): raise it when a change can give another plan. */
export const ALG04_VERSION = 'alg04-1.1.0';

export interface PlannerOptions {
  /**
   * TESTS ONLY: rules switched off to prove that the PlanValidator catches each of them. The default is
   * every rule, and createPlanner() (plan-engine.ts) never passes this option.
   */
  withoutChecks?: readonly FeasibilityCheck[];
  /** TESTS ONLY: moves of the local search left out, to measure what one brings (eval:routing). */
  withoutMoves?: readonly MoveKind[];
}

export class InsertionLocalSearchPlanner implements RoutePlanner {
  private readonly checks: ReadonlySet<FeasibilityCheck>;
  private readonly withoutMoves: ReadonlySet<MoveKind>;

  constructor(
    private readonly cost: CostCalculator,
    options: PlannerOptions = {},
  ) {
    const off = new Set(options.withoutChecks ?? []);
    this.checks = new Set(FEASIBILITY_CHECKS.filter((c) => !off.has(c)));
    this.withoutMoves = new Set(options.withoutMoves ?? []);
  }

  solve(problem: RoutingProblem, options: SolveOptions = {}): PlanOutcome {
    const net = new Network(problem);
    const pairing = pairTankers(net);
    const missing = missingResources(net, pairing);
    if (missing.length > 0) return { kind: 'missing', missing };

    const first = this.attempt(net, pairing, net.stations, options);
    if (fixedDelivered(net, first)) return { kind: 'plan', result: first };
    const fixed = net.stations.filter((s) => fixedFuels(s).length > 0);
    const others = net.stations.filter((s) => !fixed.includes(s));
    const second = this.attempt(net, pairing, [...fixed, ...others], options);
    return { kind: 'plan', result: fixedDelivered(net, second) ? second : first };
  }

  /** One construction, with the stations' turns in this order, then the search. */
  private attempt(
    net: Network,
    pairing: Pairing,
    order: readonly RoutingStation[],
    options: SolveOptions,
  ): RoutingResult {
    const construction = new Construction(net, pairing, this.checks);
    const plan: PlanState = {
      ctx: {
        net,
        ledger: new StockLedger(net, this.checks.has('stock')),
        pairing,
        rules: {
          closestWarehouse: this.checks.has('closest_warehouse'),
          homeWarehouse: this.checks.has('home_warehouse'),
        },
      },
      construction,
      objective: new PlanObjective(
        net,
        construction.tankers.map((t) => t.pair.tanker),
      ),
      rows: new Map(),
    };
    // One loop, in global priority order at the first try: the stock a station takes depends on the stations before it.
    for (const station of order) placeStation(plan, station);
    const timeLimited = improve(
      plan,
      {
        seed: options.seed ?? DEFAULT_SEED,
        maxEvals: options.maxEvals ?? DEFAULT_MAX_EVALS,
        shouldStop: options.shouldStop ?? (() => false),
      },
      this.withoutMoves,
    );
    const rows = [...plan.rows.values()];
    const lists = {
      unserved: rows.flatMap((r) => r.unserved),
      fallbacks: rows.flatMap((r) => r.fallbacks),
      unpaired: pairing.unpaired,
    };
    return planResult(net, this.cost, construction, lists, timeLimited);
  }
}

/** Does every fuel with fixed litres have its delivery? */
function fixedDelivered(net: Network, { routes }: RoutingResult): boolean {
  const delivered = new Set(
    routes.flatMap((r) =>
      r.stops.flatMap((s) => s.quantities.map((q) => `${s.stationId}|${q.fuelTypeId}`)),
    ),
  );
  return net.stations.every((s) =>
    fixedFuels(s).every((f) => delivered.has(`${s.stationId}|${f.fuelTypeId}`)),
  );
}
