import { Injectable } from '@nestjs/common';
import {
  ActionSnapshot,
  DecidedActionSnapshot,
  DecidedPlanSnapshot,
  type DecisionQuery,
  DecisionRisk,
  PlanSnapshot,
} from '@venzini/contracts';
import { z } from 'zod';
import { PrismaService } from '../core/prisma/prisma.service';
import { Prisma } from '../generated/prisma/client';
import type { HistoryRow, LogRow } from './history';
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

/** The `type` filter: the same rule as the label of an entry (planLabel), so both always agree. */
const OF_TYPE: Record<NonNullable<DecisionQuery['type']>, Prisma.Sql> = {
  approved: Prisma.sql`e.decision = 'approved'`,
  rejected: Prisma.sql`e.decision = 'rejected'`,
  modified: Prisma.sql`e.decision = 'approved' AND e.was_edited`,
  not_dispatched: Prisma.sql`e.decision = 'rejected'`,
};

/** The name in the entry itself; the sample entries have none, so their account's. */
const MANAGER_NAME = Prisma.sql`coalesce(e.final_version->>'manager_name', u.full_name)`;

/**
 * The search box: a station (ID, name at the decision, name today) or a manager (the same two names). `strpos` and
 * not LIKE, so % and _ are plain characters.
 */
function matches(text: string): Prisma.Sql {
  const fields = [
    Prisma.sql`e.station_id`,
    Prisma.sql`s.name`,
    Prisma.sql`e.original_recommendation->>'station_name'`,
    Prisma.sql`u.full_name`,
    MANAGER_NAME,
  ];
  const found = fields.map((f) => Prisma.sql`strpos(lower(${f}), lower(${text})) > 0`);
  return Prisma.sql`(${Prisma.join(found, ' OR ')})`;
}

/**
 * 00:00 Tunis time of a day, `plus` days later (UTC+01:00 all year, SDD 6.5). In SQL and not with tunisInstant: that of
 * 1 Jan of the year 1 is in the year before, which a JavaScript date cannot give to PostgreSQL.
 */
const midnight = (day: string, plus: 0 | 1) =>
  Prisma.sql`((${day}::date + ${plus}::int)::timestamp AT TIME ZONE INTERVAL '01:00')`;

function filterOf({ from, to, type, station, user, q }: DecisionQuery): Prisma.Sql {
  const text = q?.trim();
  const all = [Prisma.sql`TRUE`];
  // Tunis days, both included.
  if (from) all.push(Prisma.sql`e.decided_at >= ${midnight(from, 0)}`);
  if (to) all.push(Prisma.sql`e.decided_at < ${midnight(to, 1)}`);
  if (type) all.push(OF_TYPE[type]);
  if (station) all.push(Prisma.sql`e.station_id = ${station}`);
  if (user) all.push(Prisma.sql`e.user_id = ${user}::uuid`);
  if (text) all.push(matches(text));
  return Prisma.join(all, ' AND ');
}

/**
 * DecisionLogRepository (MOD-DEC, TBL-24): append, list and get only (BR-13, NFR-14). There is no method that changes
 * or deletes an entry, and the database refuses it too.
 */
@Injectable()
export class DecisionLogRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Inside the transaction of the decision: both are stored or neither is (FR-71). */
  async append(tx: Prisma.TransactionClient, entries: readonly NewLogEntry[]): Promise<void> {
    await tx.decisionLogEntry.createMany({ data: entries.map((e) => NewLogEntry.parse(e)) });
  }

  /**
   * One page, newest first (FR-73); then the plan entry, the station and the entry ID, so that entries of the same
   * moment always have one order and pages never overlap. `user` must be a UUID.
   */
  async list(query: DecisionQuery): Promise<{ items: HistoryRow[]; total: number }> {
    const from = Prisma.sql`
        FROM decision_log_entry e
        JOIN app_user u ON u.id = e.user_id
        LEFT JOIN station s ON s.station_id = e.station_id
       WHERE ${filterOf(query)}`;
    const items = await this.prisma.$queryRaw<HistoryRow[]>`
      SELECT e.entry_id, e.decided_at, e.user_id, ${MANAGER_NAME} AS manager_name, e.scope::text AS scope,
             e.decision::text AS decision, e.station_id, e.was_edited, e.risks_shown,
             e.cost_optimal::float8 AS cost_optimal, e.cost_final::float8 AS cost_final,
             e.cost_diff_pct::float8 AS cost_diff_pct
      ${from}
       ORDER BY e.decided_at DESC, (e.scope = 'plan') DESC, e.station_id, e.entry_id
       LIMIT ${query.page_size} OFFSET ${(query.page - 1) * query.page_size}`;
    // A COUNT without GROUP BY always returns exactly one row.
    const [{ total }] = await this.prisma.$queryRaw<[{ total: number }]>`
      SELECT count(*)::int AS total ${from}`;
    return { items, total };
  }

  /** One entry with every column; `id` must be a UUID. */
  async get(id: string): Promise<LogRow | null> {
    return this.prisma.decisionLogEntry.findUnique({
      where: { entry_id: id },
      include: { user: { select: { full_name: true } } },
    });
  }
}
