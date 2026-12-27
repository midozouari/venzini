import { Injectable } from '@nestjs/common';
import {
  ActionSnapshot,
  DecidedActionSnapshot,
  DecidedPlanSnapshot,
  DecisionRisk,
  PlanSnapshot,
} from '@venzini/contracts';
import { z } from 'zod';
import type { Prisma } from '../generated/prisma/client';
import { LoggedEdit } from './snapshots';

/** What every entry has; the snapshots and the stop depend on its scope. */
const Entry = z.strictObject({
  entry_id: z.uuid(),
  decided_at: z.date(),
  user_id: z.uuid(),
  plan_id: z.string(),
  delivery_day: z.date(),
  decision: z.enum(['approved', 'rejected']),
  was_edited: z.boolean(),
  edits: z.array(LoggedEdit),
  risks_shown: z.array(z.strictObject(DecisionRisk.shape)),
  cost_optimal: z.number().nullable(),
  cost_final: z.number().nullable(),
  cost_diff_pct: z.number().nullable(),
  note: z.string().max(500).nullable(),
  input_versions: z.record(z.string(), z.string()),
  correlation_id: z.string(),
});

/** One entry of TBL-24, checked before it is written: once stored it can never be corrected. */
export const NewLogEntry = z.discriminatedUnion('scope', [
  Entry.extend({
    scope: z.literal('action'),
    stop_id: z.string(),
    station_id: z.string(),
    original_recommendation: ActionSnapshot,
    final_version: DecidedActionSnapshot,
  }),
  Entry.extend({
    scope: z.literal('plan'),
    original_recommendation: PlanSnapshot,
    final_version: DecidedPlanSnapshot,
  }),
]);
export type NewLogEntry = z.infer<typeof NewLogEntry>;

/**
 * DecisionLogRepository (MOD-DEC, TBL-24): append only (BR-13, NFR-14). There is no method that changes or deletes an
 * entry, and the database refuses it too. The reads come with API-17 and API-18.
 */
@Injectable()
export class DecisionLogRepository {
  /** Inside the transaction of the decision: both are stored or neither is (FR-71). */
  async append(tx: Prisma.TransactionClient, entries: readonly NewLogEntry[]): Promise<void> {
    await tx.decisionLogEntry.createMany({ data: entries.map((e) => NewLogEntry.parse(e)) });
  }
}
