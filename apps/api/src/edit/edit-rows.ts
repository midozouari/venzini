// The rows an edit adds (TBL-22 risk, TBL-23 plan_edit) and the answer of API-14, from the engine's values. Pure.
import type { Limits, PlanView } from '@venzini/contracts';
import { z } from 'zod';
import { editRiskReason, limitHint } from '../explanation/edit-reasons';
import { tripKey } from '../routing/engine/network';
import type { TripRef } from '../routing/engine/routing-types';
import type { StoredPlan } from '../routing/plan-view';
import type { EditRisk } from './engine/edit-analyzer';
import type { QuantityLimit } from './engine/quantity-limit';

type FuelName = (fuelTypeId: string) => string;

export interface RiskRow extends Pick<
  PlanView['risks'][number],
  'type' | 'severity' | 'affected' | 'reason'
> {
  /** TBL-22: the minutes late or the % extra; null for the other risks. */
  measured_value: number | null;
}

function measuredValue(risk: EditRisk): number | null {
  if ('lateMin' in risk) return risk.lateMin;
  return 'pct' in risk ? risk.pct : null;
}

/** The risks with the IDs of the stored plan, in the engine's order. */
export function riskRows(
  plan: StoredPlan,
  risks: readonly EditRisk[],
  fuelName: FuelName,
): RiskRow[] {
  const routeIds = new Map(plan.routes.map((r) => [tripKey(r.tanker_id, r.trip_no), r.route_id]));
  const stopIds = new Map(
    plan.routes.flatMap((r) => r.stops.map((s) => [s.station_id, s.stop_id] as const)),
  );
  const routeId = ({ tankerId, tripNo }: TripRef) => routeIds.get(tripKey(tankerId, tripNo))!;
  return risks.map((risk) => ({
    type: risk.type,
    severity: risk.severity,
    measured_value: measuredValue(risk),
    affected: {
      routes: risk.affected.trips.map(routeId),
      stops: risk.affected.stations.map((id) => stopIds.get(id)!),
      segments: risk.affected.segments.map((s) => `${routeId(s)}#${s.index}`),
    },
    reason: editRiskReason(risk, fuelName),
  }));
}

/**
 * plan_edit.before and .after (TBL-23): the changed stops only, as they were and as they are. `station_id` is the
 * one the manager moved, null for a reset. The first edit copies the plan, so its stops change ID: compare the
 * two sides by station.
 */
export const EditSnapshot = z.strictObject({
  station_id: z.string().nullable(),
  stops: z.array(
    z.strictObject({
      stop_id: z.string(),
      station_id: z.string(),
      route_id: z.string(),
      tanker_id: z.string(),
      trip_no: z.number().int(),
      stop_order: z.number().int(),
      est_arrival: z.iso.datetime(),
      quantities: z.array(
        z.strictObject({ fuel_type_id: z.string(), litres: z.number().int().min(0) }),
      ),
    }),
  ),
});
export type EditSnapshot = z.infer<typeof EditSnapshot>;

const snapshotsOf = (plan: StoredPlan): EditSnapshot['stops'] =>
  plan.routes.flatMap((r) =>
    r.stops.map((s) => ({
      stop_id: s.stop_id,
      station_id: s.station_id,
      route_id: r.route_id,
      tanker_id: r.tanker_id,
      trip_no: r.trip_no,
      stop_order: s.stop_order,
      est_arrival: s.est_arrival.toISOString(),
      quantities: s.quantities.map((q) => ({ fuel_type_id: q.fuel_type_id, litres: q.final_l })),
    })),
  );

/** What a change of a stop is, whatever its IDs. */
const placeOf = ({ stop_id: _stop, route_id: _route, ...place }: EditSnapshot['stops'][number]) =>
  JSON.stringify(place);

export function editSnapshots(
  before: StoredPlan,
  after: StoredPlan,
  station_id: string | null,
): { before: EditSnapshot; after: EditSnapshot } {
  const [old, now] = [snapshotsOf(before), snapshotsOf(after)];
  const changedFrom = (others: EditSnapshot['stops']) => {
    const places = new Set(others.map(placeOf));
    return (s: EditSnapshot['stops'][number]) => !places.has(placeOf(s));
  };
  return {
    before: { station_id, stops: old.filter(changedFrom(now)) },
    after: { station_id, stops: now.filter(changedFrom(old)) },
  };
}

/** API-14: the limits in litres and the sentence that names the binding one (FR-75). */
export function limitsView(limit: QuantityLimit, stationId: string, fuel: string): Limits {
  const { tanker, tank, warehouse } = limit;
  return {
    max_l: limit.maxL,
    binding_limit: limit.binding,
    limits: {
      tanker: {
        tanker_id: tanker.tankerId,
        capacity_l: tanker.capacityL,
        assigned_other_l: tanker.assignedOtherL,
        free_l: tanker.freeL,
      },
      tank: tank && { free_storage_l: tank.freeL },
      warehouse: { warehouse_id: warehouse.warehouseId, remaining_l: warehouse.freeL },
    },
    hint: limitHint(limit, stationId, fuel),
  };
}
