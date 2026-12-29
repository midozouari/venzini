// API-17, API-18 · Decision history (SDD 5.6.5, TBL-24).
import { z } from 'zod';
import {
  ID_MAX_LENGTH,
  IsoDateTime,
  Litres,
  LocalDate,
  LocalTime,
  noNul,
  paginated,
  PageQuery,
  RiskLevel,
  Severity,
  UserRef,
  Usd,
} from './common';

export const PlanLabel = z.enum(['as recommended', 'modified', 'not dispatched']);
export type PlanLabel = z.infer<typeof PlanLabel>;

export const DecisionTypeFilter = z.enum(['approved', 'rejected', 'modified', 'not_dispatched']);

export const DecisionQuery = PageQuery.extend({
  from: LocalDate.optional(),
  to: LocalDate.optional(),
  type: DecisionTypeFilter.optional(),
  station: noNul(z.string().max(ID_MAX_LENGTH)).optional(),
  user: noNul(z.string().max(ID_MAX_LENGTH)).optional(),
  q: noNul(z.string().max(80)).optional(),
}).refine((v) => !v.from || !v.to || v.from <= v.to, {
  path: ['to'],
  message: 'must be on or after the start date',
});
export type DecisionQuery = z.infer<typeof DecisionQuery>;

export const DecisionListItem = z.object({
  entry_id: z.string(),
  decided_at: IsoDateTime,
  manager: UserRef,
  scope: z.enum(['action', 'plan']),
  decision: z.enum(['approved', 'rejected']),
  station_id: z.string().nullable(),
  plan_label: PlanLabel,
  cost_diff_usd: Usd.nullable(),
  cost_diff_pct: z.number().nullable(),
  risk_count: z.number().int().min(0),
  max_severity: Severity.nullable(),
});
export type DecisionListItem = z.infer<typeof DecisionListItem>;

export const DecisionList = paginated(DecisionListItem);
export type DecisionList = z.infer<typeof DecisionList>;

// What v1 writes in a snapshot (P7): IDs with their names, so an entry can be read alone after a station, a
// driver or a manager is renamed. Strict: an unknown or missing key is never stored.
const SnapshotFuel = z.strictObject({
  fuel_type_id: z.string(),
  fuel_name: z.string(),
  litres: Litres,
});
const SnapshotVisit = z.strictObject({
  stop_id: z.string(),
  station_id: z.string(),
  station_name: z.string(),
  stop_order: z.number().int().min(1),
  est_arrival: IsoDateTime,
  quantities: z.array(SnapshotFuel),
});
const SnapshotTruck = z.strictObject({
  tanker_id: z.string(),
  tanker_capacity_l: Litres,
  trip_no: z.number().int().min(1),
  driver_id: z.string(),
  driver_name: z.string(),
  warehouse_id: z.string(),
  warehouse_name: z.string(),
});

/** One delivery as the system recommended it. */
export const ActionSnapshot = z.strictObject({
  plan_id: z.string(),
  ...SnapshotVisit.shape,
  ...SnapshotTruck.shape,
  window_open: LocalTime,
  window_close: LocalTime,
  risk_level: RiskLevel,
  hours_to_stockout: z.number().nullable(),
  reason: z.string(),
});
export type ActionSnapshot = z.infer<typeof ActionSnapshot>;

/** One delivery as it was decided, and by whom. */
export const DecidedActionSnapshot = ActionSnapshot.extend({ manager_name: z.string() });

const SnapshotTrip = z.strictObject({
  ...SnapshotTruck.shape,
  est_departure: IsoDateTime,
  est_return: IsoDateTime,
  km: z.number().min(0),
  minutes: z.number().int().min(0),
  litres: Litres,
  cost_usd: Usd.nullable(),
  stops: z.array(SnapshotVisit),
});

/** The whole plan as the system recommended it: totals, counts, and each trip with its stops. */
export const PlanSnapshot = z.strictObject({
  plan_id: z.string(),
  routes: z.number().int().min(0),
  stops: z.number().int().min(0),
  total_km: z.number().min(0),
  total_minutes: z.number().int().min(0),
  total_litres: Litres,
  total_cost_usd: Usd.nullable(),
  trips: z.array(SnapshotTrip),
});
export type PlanSnapshot = z.infer<typeof PlanSnapshot>;

/** The whole plan as it was decided: also what happened to each stop, and by whom. */
export const DecidedPlanSnapshot = PlanSnapshot.extend({
  manager_name: z.string(),
  trips: z.array(
    SnapshotTrip.extend({
      stops: z.array(SnapshotVisit.extend({ decision_status: z.enum(['approved', 'rejected']) })),
    }),
  ),
});
export type DecidedPlanSnapshot = z.infer<typeof DecidedPlanSnapshot>;

/** One delivery in the sample history and in the MVP mock: fewer keys, as strict. */
const SampleActionSnapshot = z.strictObject({
  plan_id: z.string(),
  station_id: z.string(),
  station_name: z.string(),
  tanker_id: z.string(),
  stop_order: z.number().int().min(1).optional(),
  est_arrival: IsoDateTime,
  quantities: z.array(z.strictObject({ fuel_type_id: z.string(), litres: Litres })),
});
/** The whole plan in the sample history and in the MVP mock: its totals only. */
const SamplePlanSnapshot = z.strictObject({
  plan_id: z.string(),
  routes: z.number().int().min(0),
  stops: z.number().int().min(0),
  total_litres: Litres,
});

/** A side of an edit: the changed stops only. */
const EditSide = z.record(z.string(), z.unknown());

export const DecisionEdit = z.object({
  edit_id: z.string(),
  kind: z.enum(['reorder', 'move', 'quantity', 'reset']),
  at: IsoDateTime,
  summary: z.string(),
  /** The changed stops before and after the edit (TBL-23); the sample entries have none. */
  before: EditSide.optional(),
  after: EditSide.optional(),
});

export const DecisionRisk = z.object({
  type: z.string(),
  severity: Severity,
  reason: z.string(),
});

/** Every TBL-24 column, snapshots included. */
export const DecisionEntry = DecisionListItem.extend({
  plan_id: z.string(),
  stop_id: z.string().nullable(),
  delivery_day: LocalDate,
  original_recommendation: z.union([
    ActionSnapshot,
    PlanSnapshot,
    SampleActionSnapshot,
    SamplePlanSnapshot,
  ]),
  final_version: z.union([
    DecidedActionSnapshot,
    DecidedPlanSnapshot,
    SampleActionSnapshot,
    SamplePlanSnapshot,
  ]),
  was_edited: z.boolean(),
  edits: z.array(DecisionEdit),
  risks_shown: z.array(DecisionRisk),
  cost_optimal: Usd.nullable(),
  cost_final: Usd.nullable(),
  note: z.string().nullable(),
  input_versions: z.record(z.string(), z.string()),
  correlation_id: z.string(),
});
export type DecisionEntry = z.infer<typeof DecisionEntry>;
