// A plan state with the trips a test chooses, on a problem of routing-kit.ts, for the local search tests
// (P6-T4). Every stop gets its full request and its stock is taken; a station on no trip is listed unserved
// with the reason `window`.
import { Alg05CostCalculator } from '../cost/engine/cost-calculator';
import { StockLedger } from '../routing/engine/allocation';
import { Construction, type StopLoad } from '../routing/engine/construction';
import { Network } from '../routing/engine/network';
import { addObjective, type Objective, PlanObjective, ZERO } from '../routing/engine/objective';
import type { PlanState } from '../routing/engine/placement';
import { pairTankers } from '../routing/engine/preflight';
import { FEASIBILITY_CHECKS } from '../routing/engine/route-planner';
import { planResult } from '../routing/engine/plan-result';
import type { RoutingProblem, RoutingResult } from '../routing/engine/routing-types';

/** The station IDs of a tanker's first and second trip. */
export type KitTrips = Record<string, readonly [readonly string[], readonly string[]]>;

export function planState(problem: RoutingProblem, trips: KitTrips): PlanState {
  const net = new Network(problem);
  const pairing = pairTankers(net);
  const construction = new Construction(net, pairing, new Set(FEASIBILITY_CHECKS));
  const ledger = new StockLedger(net);
  const rows: PlanState['rows'] = new Map();
  const stop = (id: string): StopLoad => {
    const quantities = net.station(id).fuels.map((f) => ({
      fuelTypeId: f.fuelTypeId,
      requestedL: f.requestedL,
      litres: f.requestedL,
    }));
    rows.set(id, { unserved: [], fallbacks: [] });
    return { stationId: id, litres: quantities.reduce((s, q) => s + q.litres, 0), quantities };
  };
  for (const t of construction.tankers) {
    const [first, second] = trips[t.pair.tanker.tankerId] ?? [[], []];
    t.trips = [first.map(stop), second.map(stop)];
    for (const s of t.trips.flat()) ledger.take(t.pair.tanker.homeWarehouseId, s.quantities);
  }
  for (const s of net.stations)
    if (!rows.has(s.stationId))
      rows.set(s.stationId, {
        unserved: s.fuels.map((f) => ({
          stationId: s.stationId,
          fuelTypeId: f.fuelTypeId,
          reason: { code: 'window', warehouseId: net.warehousesByDistance(s.stationId)[0]! },
        })),
        fallbacks: [],
      });
  return {
    ctx: { net, ledger, pairing, rules: { closestWarehouse: true, homeWarehouse: true } },
    construction,
    objective: new PlanObjective(
      net,
      construction.tankers.map((t) => t.pair.tanker),
    ),
    rows,
  };
}

/** The plan of these trips as the engine returns it, whether or not they respect the rules. */
export function planOf(problem: RoutingProblem, trips: KitTrips): RoutingResult {
  const { ctx, construction, rows } = planState(problem, trips);
  const lists = {
    unserved: [...rows.values()].flatMap((r) => r.unserved),
    fallbacks: [],
    unpaired: ctx.pairing.unpaired,
  };
  return planResult(ctx.net, new Alg05CostCalculator(), construction, lists, false);
}

/** The trips of a plan as "T1/1: A B". */
export const tripTexts = ({ routes }: RoutingResult): string[] =>
  routes.map((r) =>
    `${r.tankerId}/${r.tripNo}: ${r.stops.map((s) => s.stationId).join(' ')}`.trim(),
  );

/** The trips as "T1: A B | C". */
export const tripsOf = ({ construction }: PlanState): string[] =>
  construction.tankers.map(
    (t) =>
      `${t.pair.tanker.tankerId}: ${t.trips.map((x) => x.map((s) => s.stationId).join(' ')).join(' | ')}`,
  );

/** Equation 23 of a whole plan state: the parts the search adds up, one tanker or station at a time. */
export function planObjective({ ctx, construction, objective }: PlanState): Objective {
  const served = new Set(
    construction.tankers.flatMap((t) => t.trips.flat().map((s) => s.stationId)),
  );
  return [
    ...construction.tankers.map(({ pair: { tanker }, trips }) =>
      objective.ofTrips(tanker, trips, construction.schedules(tanker, trips)),
    ),
    ...ctx.net.stations.filter((s) => !served.has(s.stationId)).map((s) => objective.ofUnserved(s)),
  ].reduce((a, b) => addObjective(a, b), ZERO);
}
