// API-11 to API-16 and API-P2: plans, edits, limits and decisions (SDD 5.6.4, 5.6.5).
import { z } from 'zod';
import { DriverRef, IsoDateTime, LocalDate, RiskLevel, Severity, Usd } from './common';

export const PlanKind = z.enum(['optimal', 'edited']);
export const PlanStatus = z.enum(['draft', 'edited', 'partly_decided', 'decided']);
export type PlanStatus = z.infer<typeof PlanStatus>;
export const DecisionStatus = z.enum(['pending', 'approved', 'rejected']);
export type DecisionStatus = z.infer<typeof DecisionStatus>;

/** Route line color tokens (FR-53, SDD 5.12.4). */
export const RouteColor = z.enum([
  'route-1',
  'route-2',
  'route-3',
  'route-4',
  'route-5',
  'route-6',
  'route-7',
  'route-8',
]);

export const PlanTotals = z.object({
  km: z.number(),
  minutes: z.number().int(),
  litres: z.number().int(),
  cost_usd: Usd.nullable(),
});

export const StopQuantity = z.object({
  fuel_type_id: z.string(),
  recommended_l: z.number().int().min(0),
  final_l: z.number().int().min(0),
});

export const Stop = z.object({
  stop_id: z.string(),
  station_id: z.string(),
  station_name: z.string(),
  stop_order: z.number().int().min(1),
  est_arrival: IsoDateTime,
  /** Minutes the tanker waits for the delivery window to open (Eq. 20, FR-78 deviation P6-T2). */
  wait_min: z.number().int().min(0),
  priority_rank: z.number().int().min(1),
  risk_level: RiskLevel,
  hours_to_stockout: z.number().nullable(),
  uncertain: z.boolean(),
  reason: z.string(),
  quantities: z.array(StopQuantity),
  decision_status: DecisionStatus,
});
export type Stop = z.infer<typeof Stop>;

export const Segment = z.object({
  from: z.string(),
  to: z.string(),
  km: z.number(),
  minutes: z.number().int(),
});

export const Compartment = z.object({
  position: z.number().int().min(1),
  size_l: z.number().int().positive(),
  fuel_type_id: z.string().nullable(),
  litres: z.number().int().min(0),
});

export const Route = z.object({
  route_id: z.string(),
  tanker_id: z.string(),
  trip_no: z.number().int().min(1).max(2),
  driver: DriverRef,
  home_warehouse_id: z.string(),
  color: RouteColor,
  est_departure: IsoDateTime,
  est_return: IsoDateTime,
  totals: PlanTotals,
  load: z.object({
    capacity_l: z.number().int(),
    assigned_l: z.number().int(),
    compartments: z.array(Compartment),
  }),
  segments: z.array(Segment),
  stops: z.array(Stop),
});
export type Route = z.infer<typeof Route>;

export const Unserved = z.object({
  station_id: z.string(),
  fuel_type_id: z.string(),
  risk_level: RiskLevel,
  hours_to_stockout: z.number().nullable(),
  reason: z.string(),
});

export const RiskType = z.enum([
  'RISK-01',
  'RISK-02',
  'RISK-03',
  'RISK-04',
  'RISK-05',
  'RISK-06',
  'RISK-07',
]);
export type RiskType = z.infer<typeof RiskType>;

export const PlanRisk = z.object({
  risk_id: z.string(),
  type: RiskType,
  severity: Severity,
  blocks_approval: z.boolean(),
  affected: z.object({
    routes: z.array(z.string()),
    stops: z.array(z.string()),
    /** Segment keys "R-02#1": route ID and segment index. */
    segments: z.array(z.string()),
  }),
  reason: z.string(),
});
export type PlanRisk = z.infer<typeof PlanRisk>;

/** The edited plan against its optimal plan (FR-43). The cost fields are null without a cost (ERR-DATA-03). */
export const Comparison = z.object({
  cost_optimal: Usd.nullable(),
  cost_new: Usd.nullable(),
  cost_diff: Usd.nullable(),
  cost_diff_pct: z.number().nullable(),
  km_diff_pct: z.number(),
  minutes_diff_pct: z.number(),
  /** FR-64, TPL-WHY-01: why the edited plan was not the recommended one; null when that is not true. */
  why: z.string().nullable(),
});

/** A fuel that comes from another warehouse because the closest one has none left (FR-34). */
const WarehouseFallback = z.strictObject({
  station_id: z.string(),
  fuel_type_id: z.string(),
  warehouse_id: z.string(),
  nearest_warehouse_id: z.string(),
});

/** A fuel delivered below its request (FR-33: stock or tanker size). */
const PartlyServed = z
  .strictObject({
    station_id: z.string(),
    fuel_type_id: z.string(),
    requested_l: z.number().int().positive(),
    delivered_l: z.number().int().positive(),
  })
  .refine((p) => p.delivered_l < p.requested_l, { message: 'must be below the requested litres' });

const FallbackForecast = z.strictObject({
  station_id: z.string(),
  fuel_type_id: z.string(),
  confidence: z.number().int().min(0).max(100),
});

/** Why the routing engine left a fuel off the plan (FR-38): the values behind the sentence of `unserved`. */
const UnservedCause = z.discriminatedUnion('code', [
  z.strictObject({ code: z.literal('no_distance') }),
  /** The manager set the litres to 0 (FR-58). */
  z.strictObject({ code: z.literal('set_to_zero') }),
  /** No warehouse named: none of them has the fuel. */
  z.strictObject({ code: z.literal('no_stock'), warehouse_id: z.string().nullable() }),
  z.strictObject({
    code: z.literal('capacity'),
    warehouse_id: z.string(),
    need_l: z.number().int().min(0),
    max_free_l: z.number().int().min(0),
  }),
  z.strictObject({
    code: z.enum(['no_pair', 'compartments', 'window', 'depot_close']),
    warehouse_id: z.string(),
  }),
]);

/**
 * What a plan must remember and could not work out again later (column plan.notes, P6-T5). Codes and values
 * only: the sentences are made when the plan is read. Parsed when written and when read; an unknown key is
 * refused. A list left out means "nothing to note": plans made before the column hold `{}`.
 */
export const PlanNotes = z.strictObject({
  fallback_forecast: z.array(FallbackForecast).default([]),
  /** Tanks left out of the plan because their level or their forecast is missing (FR-14, ERR-DATA-01). */
  data_unavailable: z
    .array(
      z.strictObject({
        station_id: z.string(),
        /** The station's tanks: when all miss the same thing, the sentence names no fuel. */
        tank_count: z.number().int().min(1),
        missing: z
          .array(
            z.strictObject({ fuel_type_id: z.string(), what: z.enum(['tank_level', 'forecast']) }),
          )
          .min(1),
      }),
    )
    .default([]),
  warehouse_fallbacks: z.array(WarehouseFallback).default([]),
  partly_served: z.array(PartlyServed).default([]),
  /** Available tankers without a driver of their warehouse (FR-35). */
  unpaired_tankers: z.array(z.string()).default([]),
  /** One item per unserved fuel, so an edited plan can be checked again (P7). Empty in older plans. */
  unserved_causes: z
    .array(
      z.strictObject({ station_id: z.string(), fuel_type_id: z.string(), cause: UnservedCause }),
    )
    .default([]),
  /** What is missing for the cost (ERR-DATA-03); empty when the cost is known. */
  cost_missing: z
    .array(
      z.discriminatedUnion('what', [
        z.strictObject({ what: z.literal('fuel_price') }),
        z.strictObject({ what: z.literal('consumption'), tanker_id: z.string() }),
      ]),
    )
    .default([]),
});
export type PlanNotes = z.infer<typeof PlanNotes>;

/** Returned by API-11, API-12, API-13 and API-P2 (SDD 5.6.4). */
export const PlanView = z.object({
  plan: z.object({
    plan_id: z.string(),
    delivery_day: LocalDate,
    kind: PlanKind,
    parent_plan_id: z.string().nullable(),
    status: PlanStatus,
    version: z.number().int().min(1),
    resource_version_id: z.string(),
    resources_changed: z.boolean(),
    time_limited: z.boolean(),
    totals: PlanTotals,
  }),
  routes: z.array(Route),
  unserved: z.array(Unserved),
  fallback_forecast: z.array(FallbackForecast),
  /** Stations with a tank left out of the plan, in the words of API-09 (FR-14). */
  data_unavailable: z.array(
    z.object({ station_id: z.string(), code: z.literal('ERR-DATA-01'), reason: z.string() }),
  ),
  /** Fuels from another warehouse than the closest one, with the reason (FR-34, TPL-FB-01). */
  warehouse_fallbacks: z.array(WarehouseFallback.extend({ reason: z.string() })),
  partly_served: z.array(PartlyServed),
  /** Available tankers left without a driver (FR-35), by ID. */
  unpaired_tankers: z.array(z.string()),
  /** ERR-DATA-03 naming what is missing; null when the cost is known. */
  cost_note: z.string().nullable(),
  /** Null for an unedited optimal plan ("Optimal plan, no changes", FR-43). */
  comparison: Comparison.nullable(),
  risks: z.array(PlanRisk),
  approval_blocked: z.boolean(),
});
export type PlanView = z.infer<typeof PlanView>;

export const GeneratePlanRequest = z.strictObject({ delivery_day: LocalDate });
export const PlanDayQuery = z.object({ day: LocalDate });

const ExpectedVersion = z.number().int().min(1);
const Position = z.number().int().min(1);

const ReorderRequest = z.strictObject({
  kind: z.literal('reorder'),
  expected_version: ExpectedVersion,
  stop_id: z.string().min(1),
  position: Position,
});
const MoveRequest = z.strictObject({
  kind: z.literal('move'),
  expected_version: ExpectedVersion,
  stop_id: z.string().min(1),
  to_route_id: z.string().min(1),
  position: Position,
});
const QuantityRequest = z.strictObject({
  kind: z.literal('quantity'),
  expected_version: ExpectedVersion,
  stop_id: z.string().min(1),
  fuel_type_id: z.string().min(1),
  litres: z.number().int('must be a whole number').min(0, 'must be 0 or more'),
  confirm_replace_route_edits: z.boolean().optional(),
});
const ResetRequest = z.strictObject({
  kind: z.literal('reset'),
  expected_version: ExpectedVersion,
});

/** API-13 edit: the kind decides the schema (SDD 5.6.4). */
export const EditRequest = z.discriminatedUnion('kind', [
  ReorderRequest,
  MoveRequest,
  QuantityRequest,
  ResetRequest,
]);
export type EditRequest = z.infer<typeof EditRequest>;

export const LimitsQuery = z.object({ stop: z.string().min(1), fuel: z.string().min(1) });

export const BindingLimit = z.enum(['tanker', 'tank', 'warehouse', 'unknown']);

/** API-14 · Maximum quantity and binding limit (ALG-07, FR-75). */
export const Limits = z.object({
  max_l: z.number().int().min(0).nullable(),
  binding_limit: BindingLimit,
  limits: z.object({
    tanker: z
      .object({
        tanker_id: z.string(),
        capacity_l: z.number().int(),
        assigned_other_l: z.number().int(),
        free_l: z.number().int(),
      })
      .nullable(),
    tank: z.object({ free_storage_l: z.number().int() }).nullable(),
    warehouse: z.object({ warehouse_id: z.string(), remaining_l: z.number().int() }).nullable(),
  }),
  hint: z.string(),
});
export type Limits = z.infer<typeof Limits>;

export const StopDecisionRequest = z.strictObject({
  decision: z.enum(['approve', 'reject']),
  expected_version: ExpectedVersion,
  // PostgreSQL text cannot hold a NUL character (SEC-P6-05).
  note: z
    .string()
    .max(500)
    .refine((text) => !text.includes('\0'), 'contains a character that is not allowed')
    .optional(),
});
export type StopDecisionRequest = z.infer<typeof StopDecisionRequest>;

const PlanRef = z.object({ plan_id: z.string(), status: PlanStatus, version: z.number().int() });

export const StopDecisionResponse = z.object({
  stop: z.object({ stop_id: z.string(), decision_status: DecisionStatus }),
  plan: PlanRef,
  /** Null for an approval; the re-plan after a rejection otherwise (FR-82). */
  replan: z
    .object({
      previous_plan_id: z.string(),
      not_dispatched: z.object({ station_id: z.string(), risk_level: RiskLevel }),
      kept_approved: z.array(z.string()),
      returned_to_pending: z.array(z.string()),
      newly_served: z.array(z.string()),
      /** Approved deliveries without a stop in the new plan, with their risk: never dropped silently. */
      no_longer_served: z.array(z.object({ station_id: z.string(), risk_level: RiskLevel })),
    })
    .nullable(),
  log_entry_ids: z.array(z.string()),
});
export type StopDecisionResponse = z.infer<typeof StopDecisionResponse>;

export const PlanDecisionRequest = z.strictObject({
  decision: z.enum(['approve_all', 'reject_all']),
  expected_version: ExpectedVersion,
});
export type PlanDecisionRequest = z.infer<typeof PlanDecisionRequest>;

export const PlanDecisionResponse = z.object({
  plan: PlanRef,
  decided_actions: z.number().int(),
  resources_locked: z.boolean(),
  log_entry_ids: z.array(z.string()),
});
export type PlanDecisionResponse = z.infer<typeof PlanDecisionResponse>;
