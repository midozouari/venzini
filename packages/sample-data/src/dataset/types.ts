// Row shapes of the 26 database tables (SDD 5.5.3), with the column names of apps/api/prisma. Dates are
// "YYYY-MM-DD", date-times ISO 8601 UTC strings, times "HH:MM", decimals numbers. Columns with database
// defaults (created_at, updated_at, generated columns, login_attempt.id) are left out unless the sample
// data needs a specific value. app_user has no password_hash: the seed (P2-T6) hashes DEMO_PASSWORD.
import type { PlanNotes, Segment as SegmentSchema } from '@venzini/contracts';
import type { z } from 'zod';
import type { ExternalFactorRow, SalesHistoryRow } from './history';

type Json = unknown;
type Segment = z.infer<typeof SegmentSchema>;

export interface FuelTypeRow {
  fuel_type_id: string;
  name: string;
  display_order: number;
}
export interface WarehouseRow {
  warehouse_id: string;
  name: string;
  latitude: number;
  longitude: number;
  status: 'active' | 'inactive';
  source: 'simulated';
}
export interface StationRow {
  station_id: string;
  name: string;
  latitude: number;
  longitude: number;
  region: string;
  window_open: string;
  window_close: string;
  serving_warehouse_id: string | null;
  status: 'active' | 'inactive';
  source: 'simulated';
}
export interface TankRow {
  station_id: string;
  fuel_type_id: string;
  capacity_l: number;
  safety_stock_l: number;
  current_level_l: number | null;
  level_updated_at: string | null;
}
export interface TankerRow {
  tanker_id: string;
  capacity_l: number;
  consumption_l_per_km: number;
  home_warehouse_id: string;
  status: 'active' | 'inactive';
  source: 'simulated';
}
export interface TankerCompartmentRow {
  tanker_id: string;
  position: number;
  size_l: number;
}
export interface DriverRow {
  driver_id: string;
  full_name: string;
  home_warehouse_id: string;
  status: 'active' | 'inactive';
}
export interface DistanceEntryRow {
  from_point_id: string;
  to_point_id: string;
  km: number;
  minutes: number;
  source: 'simulated';
}
export interface ParameterRow {
  key: string;
  valid_from: string;
  value: number;
  unit: string;
  changed_by: string | null;
}
export interface AppUserRow {
  id: string;
  full_name: string;
  login: string;
  role: 'manager' | 'dispatcher' | 'admin';
  status: 'active' | 'inactive';
  locked_until: string | null;
  created_at: string;
}
export interface SessionRow {
  id: string;
  user_id: string;
  last_seen_at: string;
  revoked_at: string | null;
  ip: string | null;
  user_agent: string | null;
  created_at: string;
}
export interface LoginAttemptRow {
  login: string;
  user_id: string | null;
  success: boolean;
  ip: string | null;
  at: string;
}
export interface ResourceVersionRow {
  resource_version_id: string;
  delivery_day: string;
  version_no: number;
  saved_by: string;
  saved_at: string;
  /** Final value; the seed inserts false and locks after the child rows (BR-30 trigger). */
  locked: boolean;
}
export interface TankerAvailabilityRow {
  resource_version_id: string;
  tanker_id: string;
  available: boolean;
}
export interface DriverAvailabilityRow {
  resource_version_id: string;
  driver_id: string;
  available: boolean;
}
export interface WarehouseStockRow {
  resource_version_id: string;
  warehouse_id: string;
  fuel_type_id: string;
  stock_l: number;
}
export interface ForecastRow {
  forecast_id: string;
  station_id: string;
  fuel_type_id: string;
  reference_date: string;
  model_version: string;
  input_version: string;
  daily_values: Json;
  factors: Json;
  overall_confidence: number;
  baseline: 'own' | 'similar_stations';
  baseline_note: string | null;
  /** P5-T4: the uncertain sentence, set exactly when overall_confidence < 70. */
  uncertain_reason: string | null;
}
export interface PlanRow {
  plan_id: string;
  delivery_day: string;
  kind: 'optimal' | 'edited';
  parent_plan_id: string | null;
  resource_version_id: string;
  data_version: string;
  model_versions: Json;
  /** Final value; for decided plans the seed inserts draft and switches after the child rows (P2-T4). */
  status: 'draft' | 'edited' | 'partly_decided' | 'decided';
  is_current: boolean;
  version: number;
  time_limited: boolean;
  unserved: Json;
  /** P6-T5: PlanNotes, codes and values (contracts/plans.ts). */
  notes: PlanNotes;
  total_km: number;
  total_minutes: number;
  total_litres: number;
  total_cost_usd: number | null;
  created_by: string;
  created_at: string;
}
export interface RouteRow {
  route_id: string;
  plan_id: string;
  tanker_id: string;
  trip_no: number;
  driver_id: string;
  color: string;
  compartment_plan: Json;
  /** P6-T5: km and minutes of each leg, the return included (BR-25). */
  segments: Segment[];
  est_departure: string;
  est_return: string;
  km: number;
  minutes: number;
  litres: number;
  cost_usd: number | null;
  actual_departure: string | null;
  actual_return: string | null;
  time_gap_min: number | null;
  trip_status: 'planned' | 'departed' | 'returned' | 'cancelled';
  cancel_reason: string | null;
  trip_updated_by: string | null;
  trip_updated_at: string | null;
}
export interface StopRow {
  stop_id: string;
  route_id: string;
  plan_id: string;
  station_id: string;
  stop_order: number;
  est_arrival: string;
  wait_min: number;
  priority_rank: number;
  risk_level: 'low' | 'medium' | 'high';
  hours_to_stockout: number | null;
  reason: string;
  uncertain: boolean;
  decision_status: 'pending' | 'approved' | 'rejected';
  decided_at: string | null;
}
export interface StopQuantityRow {
  stop_id: string;
  fuel_type_id: string;
  recommended_l: number;
  final_l: number;
}
export interface RiskRow {
  risk_id: string;
  plan_id: string;
  type: string;
  severity: 'low' | 'medium' | 'high';
  measured_value: number | null;
  affected: Json;
  reason: string;
}
export interface PlanEditRow {
  edit_id: string;
  plan_id: string;
  user_id: string;
  kind: 'reorder' | 'move' | 'quantity' | 'reset';
  before: Json;
  after: Json;
  created_at: string;
}
export interface DecisionLogEntryRow {
  entry_id: string;
  decided_at: string;
  user_id: string;
  scope: 'action' | 'plan';
  plan_id: string;
  stop_id: string | null;
  delivery_day: string;
  station_id: string | null;
  decision: 'approved' | 'rejected';
  original_recommendation: Json;
  final_version: Json;
  was_edited: boolean;
  edits: Json;
  risks_shown: Json;
  cost_optimal: number | null;
  cost_final: number | null;
  cost_diff_pct: number | null;
  note: string | null;
  input_versions: Json;
  correlation_id: string;
}

/** All 26 tables, in a valid insert order (foreign keys first). */
export interface Dataset {
  fuel_type: FuelTypeRow[];
  warehouse: WarehouseRow[];
  station: StationRow[];
  tank: TankRow[];
  tanker: TankerRow[];
  tanker_compartment: TankerCompartmentRow[];
  driver: DriverRow[];
  sales_history: SalesHistoryRow[];
  external_factor: ExternalFactorRow[];
  distance_entry: DistanceEntryRow[];
  app_user: AppUserRow[];
  parameter: ParameterRow[];
  session: SessionRow[];
  login_attempt: LoginAttemptRow[];
  resource_version: ResourceVersionRow[];
  tanker_availability: TankerAvailabilityRow[];
  driver_availability: DriverAvailabilityRow[];
  warehouse_stock: WarehouseStockRow[];
  forecast: ForecastRow[];
  plan: PlanRow[];
  route: RouteRow[];
  stop: StopRow[];
  stop_quantity: StopQuantityRow[];
  risk: RiskRow[];
  plan_edit: PlanEditRow[];
  decision_log_entry: DecisionLogEntryRow[];
}

/** Highest number used per generated-ID sequence; the seed moves each sequence past it. */
export interface SequenceMaxima {
  resource_version_seq: number;
  plan_seq: number;
  route_seq: number;
  stop_seq: number;
  risk_seq: number;
  plan_edit_seq: number;
}
