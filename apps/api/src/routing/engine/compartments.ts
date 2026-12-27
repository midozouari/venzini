// Tanker compartments (BR-31, FR-31, D-19): each compartment holds one fuel and never more than its size.
// A load per fuel fits when the compartments can be shared out so each fuel's compartments together hold
// its load. Tankers have a handful of compartments, so every sharing is tried: (fuels + 1) ^ compartments.
import { floorStep, type Tanker } from './network';
import type { PlannedCompartment } from './routing-types';

/** A load: litres per fuel, fuels in ID order, each above 0. */
export type Load = readonly (readonly [fuelTypeId: string, litres: number])[];

/** Compartment i gets fuel `assignment[i]` (an index into the load) or -1 (empty). */
type Assignment = readonly number[];

/** Every assignment of the compartments, in a fixed order: digit i (base fuels + 1) is compartment i. */
function* assignments(compartments: number, fuels: number): Generator<Assignment> {
  const base = fuels + 1;
  const total = base ** compartments;
  for (let code = 0; code < total; code++) {
    const a: number[] = [];
    let c = code;
    for (let i = 0; i < compartments; i++) {
      a.push((c % base) - 1);
      c = Math.floor(c / base);
    }
    yield a;
  }
}

/** The space each fuel gets under an assignment. */
function spaces(sizes: readonly number[], a: Assignment, fuels: number): number[] {
  const space = Array.from({ length: fuels }, () => 0);
  a.forEach((f, i) => {
    if (f >= 0) space[f]! += sizes[i]!;
  });
  return space;
}

const holds = (sizes: readonly number[], a: Assignment, load: Load) =>
  spaces(sizes, a, load.length).every((s, f) => s >= load[f]![1]);

/**
 * BR-31: the assignment that holds the load with the fewest compartments; ties go to the first in the fixed
 * order of `assignments` (compartment 1 is the fastest-changing digit). Null when the load cannot be held.
 */
export function assignCompartments(sizes: readonly number[], load: Load): Assignment | null {
  let best: Assignment | null = null;
  let bestUsed = Infinity;
  for (const a of assignments(sizes.length, load.length)) {
    const used = a.filter((f) => f >= 0).length;
    if (used < bestUsed && holds(sizes, a, load)) {
      best = a;
      bestUsed = used;
    }
  }
  return best;
}

/**
 * Eq. 35 (ALG-07): the most litres of one more fuel that fit beside `others`, which keep enough compartments of
 * their own; 0 when the others alone do not fit.
 */
export function roomBeside(sizes: readonly number[], others: Load): number {
  let most = 0;
  for (const a of assignments(sizes.length, others.length)) {
    if (!holds(sizes, a, others)) continue;
    most = Math.max(
      most,
      sizes.reduce((sum, size, i) => (a[i]! < 0 ? sum + size : sum), 0),
    );
  }
  return most;
}

/** Eq. 30: the fewest litres to take off a load so that it fits, per fuel; empty when it already fits. */
export function fewestToRemove(sizes: readonly number[], load: Load): Load {
  let best: number[] | null = null;
  let fewest = Infinity;
  for (const a of assignments(sizes.length, load.length)) {
    const over = spaces(sizes, a, load.length).map((s, f) => Math.max(0, load[f]![1] - s));
    const total = over.reduce((sum, l) => sum + l, 0);
    if (total < fewest) [best, fewest] = [over, total];
  }
  return load.flatMap(([fuel], f) => (best![f]! > 0 ? [[fuel, best![f]!] as const] : []));
}

/** Memoised "does this load fit this tanker's compartments" (BR-31), for the many insertion candidates. */
export class CompartmentCheck {
  private readonly cache = new Map<string, boolean>();

  fits(tanker: Tanker, load: Load): boolean {
    const fuels = load.map(([f, l]) => `${f}:${l}`).join(',');
    const key = `${tanker.tankerId}|${fuels}`;
    let fit = this.cache.get(key);
    if (fit === undefined) {
      fit = assignCompartments(tanker.sizes, load) !== null;
      this.cache.set(key, fit);
    }
    return fit;
  }
}

/**
 * Without a fitting assignment (possible only when a test removes the capacity or compartment check), the
 * compartments are shared out in turn so the overfill shows and the PlanValidator reports it (BR-06, BR-31).
 */
const roundRobin = (compartments: number, fuels: number): Assignment =>
  Array.from({ length: compartments }, (_, i) => (fuels === 0 ? -1 : i % fuels));

/**
 * The final compartment plan of a trip (route.compartment_plan): each fuel fills its compartments in
 * position order, each up to its size; anything left of a fuel stays in its last compartment.
 */
export function compartmentPlan(tanker: Tanker, load: Load): PlannedCompartment[] {
  const a = assignCompartments(tanker.sizes, load) ?? roundRobin(tanker.sizes.length, load.length);
  const left = load.map(([, l]) => l);
  const lastOf = load.map((_, f) => a.lastIndexOf(f));
  const positions = [...tanker.compartments].sort((x, y) => x.position - y.position);
  return positions.map((c, i) => {
    const f = a[i]!;
    if (f < 0) return { position: c.position, sizeL: c.sizeL, fuelTypeId: null, litres: 0 };
    const litres = i === lastOf[f] ? left[f]! : Math.min(c.sizeL, left[f]!);
    left[f]! -= litres;
    return { position: c.position, sizeL: c.sizeL, fuelTypeId: load[f]![0], litres };
  });
}

/**
 * What one tanker can carry of an ordered request: whole 100 L, the first fuel filled first. The first `whole`
 * fuels (litres fixed by the manager, P7) are carried exactly or not at all.
 */
function bestOnTanker(sizes: readonly number[], request: Load, whole: number): number[] {
  let best: number[] = request.map(() => 0);
  for (const a of assignments(sizes.length, request.length)) {
    const space = spaces(sizes, a, request.length);
    const amounts = request.map(([, l], f) => {
      if (f < whole) return space[f]! >= l ? l : 0;
      return floorStep(Math.min(l, space[f]!));
    });
    if (compareDesc(amounts, best) < 0) best = amounts;
  }
  return best;
}

/** Lexicographic, larger first: negative when `a` is better. */
function compareDesc(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return b[i]! - a[i]!;
  return 0;
}

/**
 * Point c (FR-28, BR-06): the size cap of a station's request at its warehouse. `request` lists the deciding
 * fuel first. The cap is what the tanker that can carry the most of the request holds on an empty trip: the
 * deciding fuel filled first, then the others; ties go to the lower tanker ID (`tankers` in ID order). With
 * fixed litres, the `whole` fixed fuels come first.
 */
export function sizeCap(tankers: readonly Tanker[], request: Load, whole = 0): number[] {
  let best: number[] = request.map(() => 0);
  for (const t of tankers) {
    const amounts = bestOnTanker(t.sizes, request, whole);
    if (compareDesc(amounts, best) < 0) best = amounts;
  }
  return best;
}
