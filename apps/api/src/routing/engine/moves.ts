// The moves of the ALG-04 local search (SDD 5.9.4, FR-41; the list is at the top of local-search.ts): every move of
// a warehouse in a fixed order, and the trips each one gives. Nothing here changes the plan or judges a move.
import { inserted, type StopLoad, type TankerTrips, type Trips } from './construction';

type Trip = 0 | 1;

/** One trip of one tanker, and the trip it sends something to. */
interface Ends {
  tanker: TankerTrips;
  trip: Trip;
  target: TankerTrips;
  targetTrip: Trip;
}

export type MoveKind = Move['kind'];
export type Move =
  | { kind: 'two_opt'; tanker: TankerTrips; trip: Trip; from: number; to: number }
  | ({ kind: 'relocate'; index: number; position: number } & Ends)
  /** The two trips change places; one of them may be empty (the trip then moves to the other tanker). */
  | ({ kind: 'whole_trip' } & Ends)
  /** Station `index` of the trip and station `targetIndex` of the target trip change places. */
  | ({ kind: 'exchange'; index: number; targetIndex: number } & Ends);

/** The new trips of one tanker after a move, and which of the two changed. */
export interface Change {
  tanker: TankerTrips;
  trips: Trips;
  changed: readonly [boolean, boolean];
}

const TRIPS: readonly Trip[] = [0, 1];

/** Every reversal of a part of a trip. */
function twoOpts(tanker: TankerTrips): Move[] {
  const moves: Move[] = [];
  for (const trip of TRIPS)
    for (let from = 0; from < tanker.trips[trip].length - 1; from++)
      for (let to = from + 1; to < tanker.trips[trip].length; to++)
        moves.push({ kind: 'two_opt', tanker, trip, from, to });
  return moves;
}

/** Can the station at tanker/trip go to this other trip? Its first trip must not be (or become) empty. */
function opens(tanker: TankerTrips, trip: Trip, target: TankerTrips, targetTrip: Trip): boolean {
  if (tanker === target && trip === targetTrip) return false;
  if (targetTrip === 0 || target.trips[1].length > 0) return true;
  return target.trips[0].length > (tanker === target ? 1 : 0);
}

/** Every position of every other trip, for one station. */
function relocations(
  tankers: readonly TankerTrips[],
  tanker: TankerTrips,
  trip: Trip,
  index: number,
): Move[] {
  const moves: Move[] = [];
  for (const target of tankers)
    for (const targetTrip of TRIPS) {
      if (!opens(tanker, trip, target, targetTrip)) continue;
      for (let position = 0; position <= target.trips[targetTrip].length; position++)
        moves.push({ kind: 'relocate', tanker, trip, index, target, targetTrip, position });
    }
  return moves;
}

/** Every trip of the tankers, the empty ones included. */
const slotsOf = (tankers: readonly TankerTrips[]) =>
  tankers.flatMap((tanker) => TRIPS.map((trip) => ({ tanker, trip })));

/** Every pair of stations of two different trips, each pair once. */
function exchanges(tankers: readonly TankerTrips[]): Move[] {
  const slots = slotsOf(tankers);
  return slots.flatMap((a, i) =>
    slots.slice(i + 1).flatMap((b) =>
      a.tanker.trips[a.trip].flatMap((_, index) =>
        b.tanker.trips[b.trip].map((_stop, targetIndex): Move => ({
          kind: 'exchange',
          ...a,
          index,
          target: b.tanker,
          targetTrip: b.trip,
          targetIndex,
        })),
      ),
    ),
  );
}

/** Every pair of trips that may change places, each pair once; an empty trip only of another tanker. */
function wholeTrips(tankers: readonly TankerTrips[]): Move[] {
  const slots = slotsOf(tankers);
  const filled = (s: { tanker: TankerTrips; trip: Trip }) => s.tanker.trips[s.trip].length > 0;
  return slots.flatMap((a, i) =>
    slots.slice(i + 1).flatMap((b): Move[] => {
      const [from, to] = filled(a) ? [a, b] : [b, a];
      if (!filled(from)) return [];
      if (
        !filled(to) &&
        (from.tanker === to.tanker || (to.trip === 1 && !to.tanker.trips[0].length))
      )
        return [];
      return [{ kind: 'whole_trip', ...from, target: to.tanker, targetTrip: to.trip }];
    }),
  );
}

/** Every move of a warehouse, in a fixed order (tankers in ID order). */
export function movesOf(tankers: readonly TankerTrips[]): Move[] {
  return [
    ...tankers.flatMap((tanker) => [
      ...twoOpts(tanker),
      ...TRIPS.flatMap((trip) =>
        tanker.trips[trip].flatMap((_, index) => relocations(tankers, tanker, trip, index)),
      ),
    ]),
    ...wholeTrips(tankers),
    ...exchanges(tankers),
  ];
}

/** When the first trip becomes empty, the second becomes the first (it then leaves from 05:00). */
const promoted = (c: Change): Change =>
  c.trips[0].length === 0 ? { ...c, trips: [c.trips[1], []], changed: [true, false] } : c;

const pair = <T>(trip: Trip, at: T, other: T): [T, T] => (trip === 0 ? [at, other] : [other, at]);
const otherTrip = (t: TankerTrips, trip: Trip) => t.trips[trip === 0 ? 1 : 0];

/** What the trip and the target trip hold after a move between two trips. */
function afterMove(
  m: Exclude<Move, { kind: 'two_opt' }>,
): [readonly StopLoad[], readonly StopLoad[]] {
  const stops = m.tanker.trips[m.trip];
  const targets = m.target.trips[m.targetTrip];
  if (m.kind === 'whole_trip') return [targets, stops];
  const stop = stops[m.index]!;
  if (m.kind === 'exchange')
    return [stops.with(m.index, targets[m.targetIndex]!), targets.with(m.targetIndex, stop)];
  return [stops.filter((_, i) => i !== m.index), inserted(targets, m.position, stop)];
}

/** The new trips of the tankers a move touches. The plan itself is not changed. */
export function changesOf(m: Move): Change[] {
  const { tanker, trip } = m;
  const stops = tanker.trips[trip];
  if (m.kind === 'two_opt') {
    const part = stops.slice(m.from, m.to + 1).reverse();
    const reversed = [...stops.slice(0, m.from), ...part, ...stops.slice(m.to + 1)];
    return [
      {
        tanker,
        trips: pair(trip, reversed, otherTrip(tanker, trip)),
        changed: pair(trip, true, false),
      },
    ];
  }
  const { target, targetTrip } = m;
  const [mine, theirs] = afterMove(m);
  if (target === tanker)
    return [promoted({ tanker, trips: pair(trip, mine, theirs), changed: [true, true] })];
  return [
    promoted({
      tanker,
      trips: pair(trip, mine, otherTrip(tanker, trip)),
      changed: pair(trip, true, false),
    }),
    {
      tanker: target,
      trips: pair(targetTrip, theirs, otherTrip(target, targetTrip)),
      changed: pair(targetTrip, true, false),
    },
  ];
}
