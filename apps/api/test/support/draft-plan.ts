// An open plan of 03 Nov written in SQL, without the engine: a copy of the decided PL-2204, put back to a
// draft. The seed held such a plan (PL-2211) until P8-T1; the migration tests need one, and it has no `inputs`,
// as every plan made before P7.
import type { Client } from 'pg';

export const DRAFT_PLAN_ID = 'PL-draft';
/** Its first route, the copy of R-07. */
export const DRAFT_ROUTE_ID = 'DR-07';

/** What the draft holds: 6 routes and 12 stops. `db` is the schema's owner. */
export async function insertDraftPlan(db: Client): Promise<void> {
  const copy = (table: string, from: string, changes: string) =>
    db.query(
      `INSERT INTO ${table} SELECT (jsonb_populate_record(NULL::${table}, to_jsonb(t) || ${changes})).*
         FROM ${table} t WHERE ${from}`,
    );
  await copy(
    'plan',
    `plan_id = 'PL-2204'`,
    `'{"plan_id": "${DRAFT_PLAN_ID}", "delivery_day": "2026-11-03", "status": "draft"}'`,
  );
  await copy(
    'route',
    `plan_id = 'PL-2204'`,
    `jsonb_build_object('plan_id', '${DRAFT_PLAN_ID}', 'route_id', 'D' || route_id, 'trip_status', 'planned',
       'actual_departure', NULL, 'actual_return', NULL, 'time_gap_min', NULL, 'cancel_reason', NULL,
       'trip_updated_by', NULL, 'trip_updated_at', NULL)`,
  );
  await copy(
    'stop',
    `plan_id = 'PL-2204'`,
    `jsonb_build_object('plan_id', '${DRAFT_PLAN_ID}', 'route_id', 'D' || route_id, 'stop_id', 'D' || stop_id,
       'decision_status', 'pending', 'decided_at', NULL)`,
  );
  await copy(
    'stop_quantity',
    `stop_id IN (SELECT stop_id FROM stop WHERE plan_id = 'PL-2204')`,
    `jsonb_build_object('stop_id', 'D' || stop_id)`,
  );
}
