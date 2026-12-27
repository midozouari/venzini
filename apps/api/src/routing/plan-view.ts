// The PlanView of a stored plan (API-11, API-12, API-P2; SDD 5.6.4). Pure. Stored costs have 3 decimals and
// shown ones 2; the shown total is the sum of the shown route costs, so the screen always adds up (AC-16).
import type { PlanNotes, PlanView } from '@venzini/contracts';
import {
  changePct,
  type Cost,
  type CostCalculator,
  costFromStored,
} from '../cost/engine/cost-calculator';
import { whyNotOptimal } from '../explanation/edit-reasons';
import { costNote, warehouseFallbackReason } from '../explanation/plan-reasons';
import { dataUnavailableReason } from '../explanation/risk-reasons';
import type { NewPlan, NewRoute, NewStop } from './plan-rows';

type Header = PlanView['plan'];
type RouteView = PlanView['routes'][number];
type StopView = RouteView['stops'][number];

export interface StoredStop extends NewStop, Pick<StopView, 'stop_id'> {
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

/** What the comparison needs of a plan (FR-43). */
export interface PlanSums extends Pick<
  StoredPlan,
  'total_km' | 'total_minutes' | 'total_cost_usd'
> {
  routes: readonly Pick<StoredRoute, 'cost_usd'>[];
}

/** What a plan needs besides its own rows. */
export interface ViewContext {
  /** The optimal plan an edited plan was copied from; null for any other plan. */
  optimal: PlanSums | null;
  compareCosts: CostCalculator['compare'];
  /** Fuel type ID → name. */
  fuelNames: ReadonlyMap<string, string>;
  /** The latest resource version of the plan's day; null when there is none. */
  latestResourceVersionId: string | null;
}

/** A stored cost as shown, with 2 decimals (SDD 5.9.5). */
const shownUsd = (stored: number | null) =>
  stored === null ? null : costFromStored(stored).shownUsd;

/** The sum of the shown route costs; null when a route has none (ERR-DATA-03). */
function shownTotal(plan: PlanSums): Cost | null {
  const total = plan.total_cost_usd === null ? null : costFromStored(plan.total_cost_usd);
  // A plan kept only as a summary (the history of the sample data) has no routes to add up.
  if (plan.routes.length === 0) return total;
  const costs = plan.routes.map((r) => r.cost_usd);
  if (total === null || costs.some((c) => c === null)) return null;
  const cents = costs.reduce<number>((sum, c) => sum + costFromStored(c!).cents, 0);
  return { ...total, cents, shownUsd: cents / 100 };
}

/** The cost part of the comparison: null where a cost is unknown (ERR-DATA-03). */
function costsOf(from: Cost | null, to: Cost | null, compareCosts: CostCalculator['compare']) {
  const known = {
    cost_optimal: from?.shownUsd ?? null,
    cost_new: to?.shownUsd ?? null,
  };
  if (!from || !to) return { ...known, cost_diff: null, cost_diff_pct: null };
  const { diffUsd, diffPct } = compareCosts(from, to);
  return { ...known, cost_diff: diffUsd, cost_diff_pct: diffPct };
}

/** FR-43, Eq. 28 and 29: the edited plan against its optimal plan, on the shown values. */
function comparisonOf(
  optimal: PlanSums,
  edited: PlanSums,
  compareCosts: CostCalculator['compare'],
): PlanView['comparison'] {
  const [from, to] = [shownTotal(optimal), shownTotal(edited)];
  const km = (plan: PlanSums) => Math.round(plan.total_km * 100);
  return {
    ...costsOf(from, to, compareCosts),
    // A plan of 0 km or 0 minutes has no stop, so there is nothing to edit in it.
    km_diff_pct: changePct(km(optimal), km(edited)) ?? 0,
    minutes_diff_pct: changePct(optimal.total_minutes, edited.total_minutes) ?? 0,
    why: whyNotOptimal(from && to ? to.cents - from.cents : null, km(edited) - km(optimal)),
  };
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
      cost_usd: shownUsd(r.cost_usd),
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
        cost_usd: shownTotal(plan)?.shownUsd ?? null,
      },
    },
    routes: plan.routes.map(routeView),
    unserved: plan.unserved,
    ...notesView(plan.notes, (fuel) => context.fuelNames.get(fuel) ?? fuel),
    // An optimal plan has none (FR-43).
    comparison: context.optimal && comparisonOf(context.optimal, plan, context.compareCosts),
    risks: plan.risks,
    approval_blocked: plan.risks.some((r) => r.blocks_approval),
  };
}
