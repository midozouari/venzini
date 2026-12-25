// TC-AI-03b (SRS 16.3, SDD 8.2): 10 generated instances of at most 8 stations, and their optimum by
// exhaustive search. The search is independent of the planner: it shares only the time and cost arithmetic
// (unloading minutes of Eq. 21, the cost per km). The instances are fixed: when the planner misses the gate
// it is reported, and the instances are never changed or replaced.
//
// One warehouse with stock for every request, and requests that fit whole on an empty trip of every tanker, so the
// quantities do not depend on the order of the stations and the optimum is over the trips alone.
import { rngFor } from '@venzini/sample-data';
import { unloadingMinutes } from '../../src/routing/engine/network';
import type { RoutingProblem } from '../../src/routing/engine/routing-types';
import { type KitStation, kitProblem } from '../../src/testing/routing-kit';
import { compareKeys, type Keys, rateOf } from './result-objective';

export const SMALL_INSTANCES = 10;

export type SmallKind = 'plain' | 'tight windows' | 'second trip';
export const kindOf = (i: number): SmallKind =>
  (['plain', 'tight windows', 'second trip'] as const)[i % 3]!;

/**
 * Two more sets of 20 instances of the same kinds, each from another seed. No gate.
 * - known: run before the exchange move, which was added because of two of them (14 and 17);
 * - new: run once, when the search with the exchange move was final.
 */
export const MORE_INSTANCES = 20;
export const knownInstance = (i: number): RoutingProblem => smallInstance(i, 'tc-ai-03b-new');
export const newInstance = (i: number): RoutingProblem => smallInstance(i, 'tc-ai-03b-exchange');

/**
 * Instance i: 5 to 8 stations within 40 km, 1 or 2 tankers. Four stations in ten run dry between 06:00 and
 * 16:00 of the day. "Tight windows": half of the stations open for 60 to 150 minutes only. "Second trip":
 * one 15,000 L tanker and 6 to 8 orders of 2,500 to 3,500 L, more than one load.
 */
export function smallInstance(i: number, stream = 'tc-ai-03b'): RoutingProblem {
  const rng = rngFor(stream, i);
  const kind = kindOf(i);
  const second = kind === 'second trip';
  const count = rng.int(second ? 6 : 5, 8);
  const stations = Array.from({ length: count }, (_, k): KitStation => {
    const hours = rng.chance(0.4) ? rng.int(6, 16) : rng.int(24, 120);
    const litres = (second ? rng.int(25, 35) : rng.int(10, 60)) * 100;
    const main = rng.chance(0.3) ? 'DIESEL' : 'P95';
    const both = !second && rng.chance(0.3);
    const open = rng.int(330, 720);
    const tight = kind === 'tight windows' && rng.chance(0.5);
    return {
      id: `S${k + 1}`,
      x: rng.int(-40, 40),
      y: rng.int(-40, 40),
      fuels: [
        { fuel: main, litres, hours },
        ...(both
          ? [{ fuel: main === 'P95' ? 'DIESEL' : 'P95', litres: rng.int(10, 40) * 100, hours: 100 }]
          : []),
      ],
      ...(tight ? { open, close: open + rng.int(60, 150) } : {}),
    };
  });
  const urgency = (s: KitStation) => Math.min(...s.fuels.map((f) => f.hours ?? Infinity));
  stations.sort((a, b) => urgency(a) - urgency(b) || a.id.localeCompare(b.id));
  const sizes = second ? [5000, 5000, 5000] : [10_000, 10_000, 10_000];
  const ids = !second && i % 2 === 1 ? ['T1', 'T2'] : ['T1'];
  return kitProblem({
    warehouses: [{ id: 'W1', x: 0, y: 0, stock: { P95: 1_000_000, DIESEL: 1_000_000 } }],
    stations,
    tankers: ids.map((id, k) => ({ id, home: 'W1', sizes, consumption: k === 0 ? 0.35 : 0.3 })),
    drivers: Object.fromEntries(ids.map((id) => [id.replace('T', 'D'), 'W1'])),
  });
}

/** The best (late stops, km) of one tanker for one set of stations. */
interface Part {
  late: number;
  km: number;
}
const better = (a: Part, b: Part | undefined) =>
  !b || a.late < b.late || (a.late === b.late && a.km < b.km);

/** Can the compartments hold the loads? Every sharing is tried, compartment by compartment. */
function holds(sizes: readonly number[], loads: readonly number[], at = 0): boolean {
  if (loads.every((l) => l <= 0)) return true;
  if (at === sizes.length) return false;
  return loads.some(
    (l, f) =>
      l > 0 &&
      holds(
        sizes,
        loads.map((x, k) => (k === f ? x - sizes[at]! : x)),
        at + 1,
      ),
  );
}

/** Every first and second trip of one tanker, in every order: the best per set of stations (bit mask). */
function bestPerSet(p: RoutingProblem, tanker: RoutingProblem['tankers'][number]) {
  const n = p.stations.length;
  const { minutes, kmHundredths } = p.matrix;
  const point = (id: string) => p.matrix.points.indexOf(id);
  const home = point(tanker.homeWarehouseId);
  const at = p.stations.map((s) => point(s.stationId));
  const unload = p.stations.map((s) =>
    unloadingMinutes(
      s.fuels.reduce((a, f) => a + f.requestedL, 0),
      p.params,
    ),
  );
  const fuels = [...new Set(p.stations.flatMap((s) => s.fuels.map((f) => f.fuelTypeId)))];
  const sizes = tanker.compartments.map((c) => c.sizeL);
  const fits = Array.from({ length: 1 << n }, (_, mask) =>
    holds(
      sizes,
      fuels.map((fuel) =>
        p.stations
          .filter((_s, k) => mask & (1 << k))
          .flatMap((s) => s.fuels.filter((f) => f.fuelTypeId === fuel))
          .reduce((a, f) => a + f.requestedL, 0),
      ),
    ),
  );
  const best: (Part | undefined)[] = [];
  best[0] = { late: 0, km: 0 };
  /** The arrival at station k from `from` at `clock`; null after its window (Eq. 20). */
  const arrivalAt = (k: number, from: number, clock: number): number | null => {
    const s = p.stations[k]!;
    const arrival = Math.max(s.windowOpenMin, clock + minutes[from]![at[k]!]!);
    return arrival > s.windowCloseMin ? null : arrival;
  };
  const lateAt = (k: number, arrival: number) => {
    const { stockoutMin } = p.stations[k]!;
    return stockoutMin !== null && arrival > stockoutMin ? 1 : 0;
  };
  /** The trip ends here: a second trip must be back by 22:00, a first one may be followed by a second. */
  const close = (trip: 1 | 2, back: number, set: number, whole: Part) => {
    if (trip === 2 && back > 22 * 60) return;
    if (better(whole, best[set])) best[set] = whole;
    if (trip === 1) visit(2, home, back + 30, 0, set, whole);
  };
  /** The tanker is at `from`, ready to drive at `clock`; `load` is this trip's set, `done` every set. */
  const visit = (
    trip: 1 | 2,
    from: number,
    clock: number,
    load: number,
    done: number,
    part: Part,
  ) => {
    for (let k = 0; k < n; k++) {
      const bit = 1 << k;
      if (done & bit || !fits[load | bit]) continue;
      const arrival = arrivalAt(k, from, clock);
      if (arrival === null) continue;
      const late = part.late + lateAt(k, arrival);
      const km = part.km + kmHundredths[from]![at[k]!]!;
      const leaves = arrival + unload[k]!;
      const whole = { late, km: km + kmHundredths[at[k]!]![home]! };
      close(trip, leaves + minutes[at[k]!]![home]!, done | bit, whole);
      visit(trip, at[k]!, leaves, load | bit, done | bit, { late, km });
    }
  };
  visit(1, home, 5 * 60, 0, 0, { late: 0, km: 0 });
  return best;
}

const lower = (a: Keys, b: Keys | undefined) => (b && compareKeys(b, a) <= 0 ? b : a);

/** The optimum of Equation 23 over every set of served stations, every tanker, trip and order. */
export function optimumOf(p: RoutingProblem): Keys {
  const n = p.stations.length;
  const all = (1 << n) - 1;
  // Per set of stations: the best (stockouts, cost) of the tankers so far. The sets of two tankers are
  // disjoint and the keys add up, so the best of the parts is the best of the whole.
  let plans: (Keys | undefined)[] = [{ stockouts: 0, priorityLeft: 0, cost: 0 }];
  for (const tanker of p.tankers) {
    const rate = rateOf(p, tanker.tankerId);
    const parts = bestPerSet(p, tanker);
    const next: (Keys | undefined)[] = [];
    for (let set = 0; set <= all; set++)
      for (let mine = set; ; mine = (mine - 1) & set) {
        const before = plans[set & ~mine];
        const part = parts[mine];
        if (before && part) {
          const keys = {
            stockouts: before.stockouts + part.late,
            priorityLeft: 0,
            cost: before.cost + part.km * rate,
          };
          next[set] = lower(keys, next[set]);
        }
        if (mine === 0) break;
      }
    plans = next;
  }
  const whole = plans.flatMap((plan, set) => (plan ? [withUnserved(p, plan, set)] : []));
  return whole.reduce((a, b) => (compareKeys(b, a) < 0 ? b : a));
}

/** Adds the stations left out of the set to keys 1 and 2. */
function withUnserved(p: RoutingProblem, plan: Keys, set: number): Keys {
  const out = p.stations.filter((_, k) => !(set & (1 << k)));
  const missed = out.filter((s) => s.fuels.some((f) => f.riskLevel === 'high')).length;
  return {
    stockouts: plan.stockouts + missed,
    priorityLeft: out.reduce((sum, s) => sum + p.stations.length + 1 - s.rank, 0),
    cost: plan.cost,
  };
}
