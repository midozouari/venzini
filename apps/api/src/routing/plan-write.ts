// What every write of an existing plan shares (P7; docs/phase-7-plan.md, points f and h; SDD 5.8, 5.10.3, NFR-26):
// the locks and the version, the status of the plan (SM-01) and the approvals a change keeps (D-23, SM-02).
import { displayDay, type PlanView } from '@venzini/contracts';
import { VenziniError } from '../core/errors/venzini-error';
import { isDayLocked, lockDay } from '../core/prisma/day-lock';
import { fromDbDate } from '../data/dates';
import { Prisma } from '../generated/prisma/client';
import type { NewPlan, NewStop } from './plan-rows';

type Header = PlanView['plan'];

/**
 * Is this the plan the manager has on screen, and can it still change? Refused, in this order: unknown plan
 * (404), replaced plan (409 ERR-API-03), decided or locked day (409 ERR-VAL-04), another version (409
 * ERR-API-03). Without the locks the answer is only true for the caller's snapshot.
 */
export async function checkPlan(
  tx: Prisma.TransactionClient,
  planId: string,
  expectedVersion: number,
  { lock = false } = {},
): Promise<void> {
  // The day of a plan never changes, so it can be read before the lock.
  const plan = await tx.plan.findUnique({
    where: { plan_id: planId },
    select: { delivery_day: true },
  });
  if (!plan) throw new VenziniError('ERR-API-01');
  const day = fromDbDate(plan.delivery_day);
  if (lock) await lockDay(tx, day);
  const rows = await tx.$queryRaw<Pick<Header, 'status' | 'version'>[]>`
    SELECT status::text AS status, version FROM plan
     WHERE plan_id = ${planId} AND is_current ${lock ? Prisma.sql`FOR UPDATE` : Prisma.empty}`;
  const now = rows[0];
  if (!now) throw new VenziniError('ERR-API-03');
  if (now.status === 'decided' || (await isDayLocked(tx, day)))
    throw new VenziniError('ERR-VAL-04', { day: displayDay(day) });
  if (now.version !== expectedVersion) throw new VenziniError('ERR-API-03');
}

/**
 * Opens a write on the plan, inside the caller's transaction: the day lock, then the row lock, then the checks.
 * The day lock comes first because a plan generation holds it to replace the current plan, so an edit and "Make
 * a new plan" run one after the other.
 */
export const lockPlan = (tx: Prisma.TransactionClient, planId: string, expectedVersion: number) =>
  checkPlan(tx, planId, expectedVersion, { lock: true });

/**
 * FR-71: why a decision could not be written: a refusal as it is, anything unexpected as ERR-SYS-04 with its cause.
 * Only for a failed transaction, so "Nothing was changed" is true.
 */
export const decisionFailure = (error: unknown): VenziniError =>
  error instanceof VenziniError ? error : new VenziniError('ERR-SYS-04', {}, { cause: error });

/**
 * SM-01, the one status rule of every write: decided when nothing is pending and something was decided,
 * partly decided when something was, otherwise the state of its kind. A plan with no stop and no rejection
 * stays a draft: without a manager's decision nothing is final (BR-01).
 */
export function planStatus(
  kind: Header['kind'],
  stops: readonly Pick<NewStop, 'decision_status'>[],
  rejectedStations: number,
): Header['status'] {
  const pending = stops.filter((s) => s.decision_status === 'pending').length;
  if (stops.length - pending + rejectedStations > 0)
    return pending === 0 ? 'decided' : 'partly_decided';
  return kind === 'edited' ? 'edited' : 'draft';
}

const litresOf = (stop: NewStop) =>
  stop.quantities
    .map((q) => `${q.fuel_type_id}=${q.final_l}`)
    .sort((a, b) => a.localeCompare(b))
    .join('|');

/**
 * D-23, SM-02: `next` with the approvals of `current`, the plan it replaces. A delivery stays approved only
 * when its tanker, its litres and its arrival are the same; every other one is pending, whatever `next` said
 * before, so an approval never comes back from an older plan.
 */
export function keepApprovals(current: NewPlan, next: NewPlan): NewPlan {
  const approved = new Map(
    current.routes.flatMap((r) =>
      r.stops
        .filter((s) => s.decision_status === 'approved')
        .map((s) => [s.station_id, { tanker: r.tanker_id, stop: s }] as const),
    ),
  );
  const decisionOf = (
    tanker: string,
    stop: NewStop,
  ): Pick<NewStop, 'decision_status' | 'decided_at'> => {
    const old = approved.get(stop.station_id);
    const same =
      old !== undefined &&
      old.tanker === tanker &&
      old.stop.est_arrival.getTime() === stop.est_arrival.getTime() &&
      litresOf(old.stop) === litresOf(stop);
    return same
      ? { decision_status: 'approved', decided_at: old.stop.decided_at }
      : { decision_status: 'pending', decided_at: null };
  };
  return {
    ...next,
    routes: next.routes.map((r) => ({
      ...r,
      stops: r.stops.map((s) => ({ ...s, ...decisionOf(r.tanker_id, s) })),
    })),
  };
}
