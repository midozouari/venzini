// The PlanView of a stored plan (API-11, API-12, API-P2; SDD 5.6.4). Pure. Stored costs have 3 decimals and
// shown ones 2; the shown total is the sum of the shown route costs, so the screen always adds up (AC-16).
import type { PlanNotes, PlanView } from '@venzini/contracts';
import { divideHalfEven } from '../cost/engine/cost-calculator';
import { costNote, warehouseFallbackReason } from '../explanation/plan-reasons';
import { dataUnavailableReason } from '../explanation/risk-reasons';
import type { NewPlan, NewRoute, NewStop } from './plan-rows';

type Header = PlanView['plan'];
type RouteView = PlanView['routes'][number];
type StopView = RouteView['stops'][number];

export interface StoredStop extends NewStop, Pick<StopView, 'stop_id' | 'decision_status'> {
  station_name: string;
}

export interface StoredRoute extends Omit<NewRoute, 'stops'> {
  route_id: string;
  driver_name: string;
  home_warehouse_id: string;
  /** The tanker's compartments (TBL-09): position → litres. */
  compartment_sizes: ReadonlyMap<number, number>;
  stops: StoredStop[];
}

export interface StoredPlan
  extends
    Omit<NewPlan, 'routes'>,
    Pick<
      Header,
      | 'plan_id'
      | 'delivery_day'
      | 'kind'
      | 'parent_plan_id'
      | 'status'
      | 'version'
      | 'resource_version_id'
    > {
  is_current: boolean;
  routes: StoredRoute[];
  risks: PlanView['risks'];
}

/** What a plan needs besides its own rows. */
export interface ViewContext {
  /** Fuel type ID → name. */
  fuelNames: ReadonlyMap<string, string>;
  /** The latest resource version of the plan's day; null when there is none. */
  latestResourceVersionId: string | null;
}

/** A stored cost in cents, half-even (SDD 5.9.5). */
const centsOf = (usd: number) => Number(divideHalfEven(BigInt(Math.round(usd * 1000)), 10n));

/** The sum of the shown route costs; null when a route has none (ERR-DATA-03). */
function shownTotal(plan: StoredPlan): number | null {
  // A plan kept only as a summary (the history of the sample data) has no routes to add up.
  if (plan.routes.length === 0)
    return plan.total_cost_usd === null ? null : centsOf(plan.total_cost_usd) / 100;
  const costs = plan.routes.map((r) => r.cost_usd);
  if (costs.some((c) => c === null)) return null;
  return costs.reduce<number>((sum, c) => sum + centsOf(c!), 0) / 100;
}

function routeView(r: StoredRoute): RouteView {
  return {
    route_id: r.route_id,
    tanker_id: r.tanker_id,
    trip_no: r.trip_no,
    driver: { driver_id: r.driver_id, full_name: r.driver_name },
    home_warehouse_id: r.home_warehouse_id,
    color: r.color,
    est_departure: r.est_departure.toISOString(),
    est_return: r.est_return.toISOString(),
    totals: {
      km: r.km,
      minutes: r.minutes,
      litres: r.litres,
      cost_usd: r.cost_usd === null ? null : centsOf(r.cost_usd) / 100,
    },
    load: {
      capacity_l: [...r.compartment_sizes.values()].reduce((a, b) => a + b, 0),
      assigned_l: r.litres,
      compartments: r.compartment_plan.map((c) => ({
        ...c,
        size_l: r.compartment_sizes.get(c.position)!,
      })),
    },
    segments: r.segments,
    stops: r.stops.map((s) => ({ ...s, est_arrival: s.est_arrival.toISOString() })),
  };
}

function notesView(
  notes: PlanNotes,
  nameOf: (fuel: string) => string,
): Pick<
  PlanView,
  | 'fallback_forecast'
  | 'data_unavailable'
  | 'warehouse_fallbacks'
  | 'partly_served'
  | 'unpaired_tankers'
  | 'cost_note'
> {
  return {
    fallback_forecast: notes.fallback_forecast,
    data_unavailable: notes.data_unavailable.map((d) => ({
      station_id: d.station_id,
      code: 'ERR-DATA-01',
      reason: dataUnavailableReason(
        d.missing.map((m) => ({ fuel: nameOf(m.fuel_type_id), what: m.what })),
        d.tank_count,
      ),
    })),
    warehouse_fallbacks: notes.warehouse_fallbacks.map((f) => ({
      ...f,
      reason: warehouseFallbackReason(f, nameOf(f.fuel_type_id)),
    })),
    partly_served: notes.partly_served,
    unpaired_tankers: notes.unpaired_tankers,
    cost_note: costNote(notes.cost_missing),
  };
}

export function toPlanView(plan: StoredPlan, context: ViewContext): PlanView {
  const latest = context.latestResourceVersionId;
  return {
    plan: {
      plan_id: plan.plan_id,
      delivery_day: plan.delivery_day,
      kind: plan.kind,
      parent_plan_id: plan.parent_plan_id,
      status: plan.status,
      version: plan.version,
      resource_version_id: plan.resource_version_id,
      // FR-11: only the current plan can still be replaced, and never once it is decided.
      resources_changed:
        plan.is_current &&
        plan.status !== 'decided' &&
        latest !== null &&
        latest !== plan.resource_version_id,
      time_limited: plan.time_limited,
      totals: {
        km: plan.total_km,
        minutes: plan.total_minutes,
        litres: plan.total_litres,
        cost_usd: shownTotal(plan),
      },
    },
    routes: plan.routes.map(routeView),
    unserved: plan.unserved,
    ...notesView(plan.notes, (fuel) => context.fuelNames.get(fuel) ?? fuel),
    // The comparison of an edited plan comes with the edits (Phase 7); an optimal plan has none (FR-43).
    comparison: null,
    risks: plan.risks,
    approval_blocked: plan.risks.some((r) => r.blocks_approval),
  };
}
