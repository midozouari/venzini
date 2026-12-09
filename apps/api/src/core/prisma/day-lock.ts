// The per-day lock of SDD 5.10.3 and the BR-30 trigger's refusal, shared by every module that writes a
// delivery day's data (resources save now; plan generation and the decision later). Kept in core so no
// module imports another for it (SDD 5.4).
import type { Prisma } from '../../generated/prisma/client';

/**
 * Takes the day's transaction-level advisory lock, pg_advisory_xact_lock(hashtext('day:' || day)):
 * a save, a plan generation or a decision of the same day waits here for the one before it; other days
 * are not affected. PostgreSQL releases it at commit or rollback, so it can never stay held.
 * Trip times (API-08) never take it: a decided day keeps recording its trips.
 */
export async function lockDay(tx: Prisma.TransactionClient, day: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`day:${day}`}))`;
}

/**
 * True when the database refused a write with a CHECK violation (SQLSTATE 23514). Prisma 7 with the pg
 * adapter wraps it as P2039 with meta.driverAdapterError.cause.originalCode = '23514', and drops the
 * constraint name; so the BR-30 trigger (constraint resource_day_locked) cannot be told apart from an
 * ordinary CHECK here: ask `isDayLocked` after the rollback.
 */
export function isCheckViolation(error: unknown): boolean {
  const adapter = (
    error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown } } } }
  )?.meta?.driverAdapterError;
  return adapter?.cause?.originalCode === '23514';
}

/** The database's own BR-30 answer: is the day's latest resource version locked? */
export async function isDayLocked(db: Prisma.TransactionClient, day: string): Promise<boolean> {
  const rows = await db.$queryRaw<{ locked: boolean }[]>`
    SELECT resource_day_is_locked(${day}::date) AS locked`;
  return rows[0]?.locked === true;
}
