// ALG-04 local search (SDD 5.9.4, FR-41), on a complete plan. Each warehouse is searched alone:
// - 2-opt: reverses a part of one trip; relocate: moves one station to any position of another trip of the
//   warehouse; whole trip: moves a trip to another tanker of the warehouse, or swaps two trips. The target may
//   be an empty first trip, or the empty second trip of a tanker whose first is not empty. Exchange: two
//   served stations of two trips of the warehouse change places, each at the other's position;
// - a move is kept only if every rule of the construction still holds and Equation 23 strictly improves.
//   First improvement: the next pass starts at once with a new list of moves;
// - when no move improves, a shake: from the best plan, 3 random feasible moves, then the search again. When
//   the warehouse has unserved stations, the shake also takes out 1 to 3 random stations and inserts them
//   again after the unserved ones. The best plan changes only for a strictly better one, and the warehouse
//   stops after 5,000 evaluations without one (docs/sdd-deviations.md, P6-T4);
// - moves are drawn in a seeded random order, one generator per warehouse from (seed, warehouse ID).
// Then the stations with no stop are tried again in priority order, and the warehouses that changed are
// searched again, until nothing changes or the budget is used.
//
// The plan is complete and valid at every moment, so the search can stop anywhere. No clock here: the caller
// gives shouldStop().
import { hashString, Rng } from '@venzini/contracts';
import { allocate } from './allocation';
import type { Construction, TankerTrips, Trips } from './construction';
import { changesOf, type Move, type MoveKind, movesOf } from './moves';
import { addObjective, compareObjective, type Objective, ZERO } from './objective';
import {
  emptyFuels,
  fixedStillAway,
  type PlanState,
  reinsert,
  removeStop,
  retryStation,
  type StationRows,
  stockReasonsHold,
} from './placement';
import type { SolveOptions } from './route-planner';
import type { RoutingStation } from './routing-types';

/** shouldStop() is asked every 1,000 evaluations of the search. */
const ASK_EVERY = 1000;
/** A warehouse stops after this many evaluations without a better plan. */
export const IDLE_EVALS = 5000;
/** Random feasible moves of one shake. */
const SHAKE_MOVES = 3;
/** Most stations taken out by a shake, when the warehouse has unserved stations. */
const SHAKE_REMOVED = 3;

/** The stations with a stop on these tankers. */
const servedIds = (tankers: readonly TankerTrips[]) =>
  new Set(tankers.flatMap((t) => t.trips.flatMap((stops) => stops.map((s) => s.stationId))));

type Plan = Pick<PlanState, 'construction' | 'objective'>;

/** Equation 23 of some tankers' trips as they are now. */
const valueOf = ({ construction, objective }: Plan, tankers: readonly TankerTrips[]): Objective =>
  tankers
    .map(({ pair: { tanker }, trips }) =>
      objective.ofTrips(tanker, trips, construction.schedules(tanker, trips)),
    )
    .reduce((a, b) => addObjective(a, b), ZERO);

/**
 * One evaluation: applies the move if it is feasible and, unless it is a shake, strictly improves Equation 23;
 * else leaves the plan exactly as it was. Only the touched tankers are compared: the rest is the same.
 */
export function tryMove(plan: Plan, move: Move, shake = false): boolean {
  const { construction, objective } = plan;
  construction.evaluations++;
  const changes = changesOf(move);
  let after: Objective = ZERO;
  for (const { tanker, trips, changed } of changes) {
    const t = tanker.pair.tanker;
    const checked = construction.check(t, trips, changed);
    if (!checked.ok) return false;
    after = addObjective(after, objective.ofTrips(t, trips, checked.schedules));
  }
  const touched = changes.map((c) => c.tanker);
  if (!shake && compareObjective(after, valueOf(plan, touched)) >= 0) return false;
  for (const { tanker, trips } of changes) tanker.trips = trips;
  return true;
}

/** The evaluation budget (the construction's evaluations included) and the caller's shouldStop(). */
class Budget {
  timeLimited = false;
  private nextAsk: number;

  constructor(
    private readonly construction: Construction,
    private readonly maxEvals: number,
    private readonly shouldStop: () => boolean,
  ) {
    this.nextAsk = construction.evaluations + ASK_EVERY;
  }

  get left(): number {
    return Math.max(0, this.maxEvals - this.construction.evaluations);
  }

  /** May `n` more candidates be checked? Asked only when there is one, so timeLimited is never a false alarm. */
  allows(n: number): boolean {
    if (this.timeLimited || n > this.left) return false;
    if (this.construction.evaluations >= this.nextAsk) {
      this.nextAsk = this.construction.evaluations + ASK_EVERY;
      this.timeLimited = this.shouldStop();
    }
    return !this.timeLimited;
  }
}

const canBeServed = ({ ctx }: PlanState, s: RoutingStation) =>
  ctx.net.hasDistances(s.stationId) && ctx.net.wantedFuels(s.stationId).length > 0;

/** The warehouse of an unserved station: the one Eq. 18 gives now, or the closest when none has its fuels. */
const warehouseOf = (plan: PlanState, s: RoutingStation): string | null =>
  canBeServed(plan, s)
    ? (allocate(plan.ctx, s).allocation?.warehouseId ??
      plan.ctx.net.warehousesByDistance(s.stationId)[0]!)
    : null;

/** The best plan of one warehouse: everything its search may change. */
interface Best {
  value: Objective;
  trips: readonly Trips[];
  stock: ReadonlyMap<string, number>;
  /** The fuels it is out of. */
  empty: readonly string[];
  rows: readonly (readonly [string, StationRows])[];
}

/**
 * The search of one warehouse. It changes only its tankers, its stock and the rows of its stations, and every
 * turn ends on the best plan, so the other warehouses never see a plan that is not kept.
 */
class WarehouseSearch {
  private readonly rng: Rng;
  private readonly home: string;
  /** Its stations: those on its tankers, and the unserved ones that belong to it (warehouseOf). */
  private stations: RoutingStation[] = [];
  private moves: Move[] = [];
  private next = 0;
  /**
   * `search`: only better moves; `shake`: `shakesLeft` random moves from the best plan; `rebuild`: the end of the
   * shake, which takes stations out and inserts them again.
   */
  private phase: 'search' | 'shake' | 'rebuild' = 'search';
  private shakesLeft = 0;
  /** Evaluations since the best plan last changed. */
  private idle = 0;
  private best!: Best;

  constructor(
    private readonly plan: PlanState,
    warehouseId: string,
    private readonly tankers: readonly TankerTrips[],
    seed: number,
    private readonly without: ReadonlySet<MoveKind>,
  ) {
    this.home = warehouseId;
    this.rng = new Rng(hashString(`${seed}|${warehouseId}`));
    this.restart();
  }

  /** Starts from the plan as it is now, which becomes the best one. */
  restart(): void {
    const { ctx, construction } = this.plan;
    const served = servedIds(construction.tankers);
    const mine = servedIds(this.tankers);
    this.stations = ctx.net.stations.filter((s) =>
      served.has(s.stationId) ? mine.has(s.stationId) : warehouseOf(this.plan, s) === this.home,
    );
    this.keep(this.value());
    this.phase = 'search';
    this.pass();
  }

  /** The stations with no stop now, in priority order. */
  private waiting(): RoutingStation[] {
    const served = servedIds(this.tankers);
    return this.stations.filter((s) => !served.has(s.stationId));
  }

  /** Equation 23 of the warehouse's trips and stations. */
  private value(): Objective {
    return this.waiting()
      .map((s) => this.plan.objective.ofUnserved(s))
      .reduce((a, b) => addObjective(a, b), valueOf(this.plan, this.tankers));
  }

  private keep(value: Objective): void {
    const { ctx, rows } = this.plan;
    this.best = {
      value,
      trips: this.tankers.map((t) => t.trips),
      stock: ctx.ledger.save(this.home),
      empty: emptyFuels(this.plan, this.home),
      rows: this.stations.map(({ stationId }) => [stationId, rows.get(stationId)!]),
    };
    this.idle = 0;
  }

  /** Keeps the plan as it is now when it is strictly better than the best one. */
  private keepIfBetter(): void {
    const value = this.value();
    if (compareObjective(value, this.best.value) >= 0) return;
    const empty = emptyFuels(this.plan, this.home);
    const refilled = this.best.empty.filter((f) => !empty.includes(f));
    if (stockReasonsHold(this.plan, this.home, refilled) && fixedStillAway(this.plan, this.home))
      this.keep(value);
  }

  private toBest(): void {
    this.tankers.forEach((t, i) => (t.trips = this.best.trips[i]!));
    this.plan.ctx.ledger.restore(this.home, this.best.stock);
    for (const [id, rows] of this.best.rows) this.plan.rows.set(id, rows);
  }

  private movesNow(): Move[] {
    const moves = movesOf(this.tankers);
    return this.without.size === 0 ? moves : moves.filter((m) => !this.without.has(m.kind));
  }

  /** A new pass with a new list of moves; with no move at all, only the rebuild of a shake can help. */
  private pass(): void {
    this.moves = this.movesNow();
    if (this.moves.length === 0) {
      this.toBest();
      this.moves = this.movesNow();
      if (this.moves.length === 0) this.phase = 'rebuild';
    }
    this.next = 0;
  }

  /** Nothing to try, or no better plan for long enough. */
  get done(): boolean {
    if (this.idle >= IDLE_EVALS || this.weight === 0) return true;
    return this.moves.length === 0 && this.waiting().length === 0;
  }

  /** Its share of the budget: its stations with a stop. */
  get weight(): number {
    return servedIds(this.tankers).size;
  }

  /** The next move of the shuffled list; the shuffle is made as the moves are drawn. */
  private draw(): Move {
    const at = this.rng.int(this.next, this.moves.length - 1);
    const move = this.moves[at]!;
    this.moves[at] = this.moves[this.next]!;
    this.moves[this.next++] = move;
    return move;
  }

  /** Takes out 1 to 3 random stations and inserts them again after the unserved ones; false: impossible. */
  private rebuild(): boolean {
    this.plan.construction.evaluations++;
    const waiting = this.waiting();
    const removed: RoutingStation[] = [];
    for (let n = this.rng.int(1, SHAKE_REMOVED); n > 0; n--) {
      const stops = this.tankers.flatMap((t) => t.trips.flat().map((stop) => ({ t, stop })));
      if (stops.length === 0) break;
      const { t, stop } = this.rng.pick(stops);
      if (removeStop(this.plan, t, stop)) removed.push(this.plan.ctx.net.station(stop.stationId));
    }
    return [...waiting, ...removed].every((s) => reinsert(this.plan, this.home, s));
  }

  /** The most evaluations the next step can use. */
  private get cost(): number {
    if (this.phase !== 'rebuild') return 1;
    const again = this.waiting().length + SHAKE_REMOVED;
    return 1 + again * (this.plan.construction.positions + again);
  }

  /** The rebuild that ends a shake; a rebuild that breaks a rule or serves nobody is dropped. */
  private endShake(): void {
    this.phase = 'search';
    if (this.rebuild() && this.weight > 0) this.keepIfBetter();
    else this.toBest();
    this.pass();
  }

  /** One move, of the search or of a shake. */
  private move(): void {
    const shaking = this.phase === 'shake';
    if (tryMove(this.plan, this.draw(), shaking)) {
      if (shaking && --this.shakesLeft === 0) this.phase = 'rebuild';
      this.keepIfBetter();
      this.pass();
    } else if (this.next === this.moves.length) {
      // No move is left: a shake makes no more of them, a finished search starts a shake from the best plan.
      if (shaking) this.phase = 'rebuild';
      else this.startShake();
      this.pass();
    }
    // Without unserved stations there is nothing to rebuild for.
    if (this.phase === 'rebuild' && this.waiting().length === 0) this.phase = 'search';
  }

  private startShake(): void {
    this.toBest();
    this.phase = 'shake';
    this.shakesLeft = SHAKE_MOVES;
  }

  /** One turn: up to `evaluations`, then back to the best plan. */
  run(evaluations: number, budget: Budget): void {
    const { construction } = this.plan;
    const end = construction.evaluations + evaluations;
    while (construction.evaluations < end && !this.done && budget.allows(this.cost)) {
      const before = construction.evaluations;
      const best = this.best;
      if (this.phase === 'rebuild') this.endShake();
      else this.move();
      if (this.best === best) this.idle += construction.evaluations - before;
    }
    this.toBest();
    if (this.done) return;
    this.phase = 'search';
    this.pass();
  }
}

/**
 * Searches the warehouses until each is done (true) or the budget is used (false). What is left of the budget
 * is shared by their share of the stations; what a warehouse does not use goes to the others.
 */
function searchAll(searches: readonly WarehouseSearch[], budget: Budget): boolean {
  for (;;) {
    const open = searches.filter((s) => !s.done);
    if (open.length === 0) return true;
    const left = budget.left;
    const stations = open.reduce((n, s) => n + s.weight, 0);
    open.forEach((s) => s.run(Math.floor((left * s.weight) / stations), budget));
    if (budget.left === left || budget.timeLimited) return false;
  }
}

/** The stations with no stop, tried again in priority order; the warehouses changed, null when stopped. */
function retryUnserved(plan: PlanState, budget: Budget): Set<string> | null {
  const { ctx, construction } = plan;
  const changed = new Set<string>();
  for (const station of ctx.net.stations) {
    if (!canBeServed(plan, station)) continue;
    if (servedIds(construction.tankers).has(station.stationId)) continue;
    if (!budget.allows(construction.positions)) return null;
    const tanker = retryStation(plan, station);
    if (tanker) changed.add(tanker.pair.tanker.homeWarehouseId);
  }
  return changed;
}

/**
 * Improves a complete plan in place; whether shouldStop() stopped it. `without`: moves left out, only for the
 * comparisons of test/ai (PlannerOptions.withoutMoves).
 */
export function improve(
  plan: PlanState,
  options: Required<SolveOptions>,
  without: ReadonlySet<MoveKind> = new Set(),
): boolean {
  const budget = new Budget(plan.construction, options.maxEvals, options.shouldStop);
  const searches = new Map(
    [...plan.ctx.pairing.pairs.keys()].map((id) => {
      const tankers = plan.construction.tankers.filter((t) => t.pair.tanker.homeWarehouseId === id);
      return [id, new WarehouseSearch(plan, id, tankers, options.seed, without)];
    }),
  );
  while (searchAll([...searches.values()], budget)) {
    const changed = retryUnserved(plan, budget);
    if (!changed || changed.size === 0) break;
    for (const id of changed) searches.get(id)!.restart();
  }
  return budget.timeLimited;
}
