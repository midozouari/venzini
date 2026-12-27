// What the decision history shows of a stored entry (API-17, API-18; FR-73, UI-07, TBL-24). Pure.
import {
  DecisionEntry,
  type DecisionListItem,
  type DecisionRisk,
  type PlanLabel,
  Severity,
} from '@venzini/contracts';
import type { z } from 'zod';
import { costFromStored } from '../cost/engine/cost-calculator';
import { fromDbDate } from '../data/dates';
import type { Prisma } from '../generated/prisma/client';

/** The columns of an entry that a line of the list needs. */
export interface HistoryRow {
  entry_id: string;
  decided_at: Date;
  user_id: string;
  /** The manager's name at the moment of the decision. */
  manager_name: string;
  scope: 'action' | 'plan';
  decision: 'approved' | 'rejected';
  station_id: string | null;
  was_edited: boolean;
  risks_shown: z.infer<typeof DecisionRisk>[];
  cost_optimal: number | null;
  cost_final: number | null;
  cost_diff_pct: number | null;
}

/** An entry with every column of TBL-24 and the account of its manager. */
export type LogRow = Prisma.DecisionLogEntryGetPayload<{
  include: { user: { select: { full_name: true } } };
}>;

/** UI-07: what became of the recommendation. */
export function planLabel({
  decision,
  was_edited,
}: Pick<HistoryRow, 'decision' | 'was_edited'>): PlanLabel {
  if (decision === 'rejected') return 'not dispatched';
  return was_edited ? 'modified' : 'as recommended';
}

/** The final cost minus the optimal one, in whole cents; null for a rejection or an unknown cost. */
function costDiff({ decision, cost_optimal, cost_final }: HistoryRow): number | null {
  if (decision === 'rejected' || cost_optimal === null || cost_final === null) return null;
  return (costFromStored(cost_final).cents - costFromStored(cost_optimal).cents) / 100;
}

export function toListItem(row: HistoryRow): DecisionListItem {
  const severities = row.risks_shown.map((r) => r.severity);
  return {
    entry_id: row.entry_id,
    decided_at: row.decided_at.toISOString(),
    manager: { id: row.user_id, full_name: row.manager_name },
    scope: row.scope,
    decision: row.decision,
    station_id: row.station_id,
    plan_label: planLabel(row),
    cost_diff_usd: costDiff(row),
    cost_diff_pct: row.cost_diff_pct,
    risk_count: severities.length,
    max_severity: Severity.options.findLast((s) => severities.includes(s)) ?? null, // low, medium, high
  };
}

const numberOf = (value: Prisma.Decimal | null) => (value === null ? null : value.toNumber());

/** The whole entry; its snapshots must have one of the strict shapes of the contract. */
export function toEntry({ user, created_at: _written, user_id, ...row }: LogRow): DecisionEntry {
  const costs = {
    cost_optimal: numberOf(row.cost_optimal),
    cost_final: numberOf(row.cost_final),
    cost_diff_pct: numberOf(row.cost_diff_pct),
  };
  const { manager_name = user.full_name } = row.final_version as { manager_name?: string };
  const risks_shown = row.risks_shown as HistoryRow['risks_shown'];
  return DecisionEntry.parse({
    ...row,
    ...toListItem({ ...row, ...costs, risks_shown, user_id, manager_name }),
    ...costs,
    delivery_day: fromDbDate(row.delivery_day),
  });
}
