// The rows of an engine result without the database (P7 Build 1): the planning facts a problem alone gives, and the
// plan as the repository would read it back.
import type { PlanningInputs, PlanningProblem } from '../../src/routing/planning-problem';
import type { RoutingProblem, RoutingResult } from '../../src/routing/engine/routing-types';
import { type NewPlan, planRows } from '../../src/routing/plan-rows';
import type { StoredPlan } from '../../src/routing/plan-view';
import { tankKey } from '../../src/risk/network-view';

export const DAY = '2026-11-03';

export function rowsOf(problem: RoutingProblem, result: RoutingResult): NewPlan {
  const fuels = [
    ...new Set(problem.stations.flatMap((s) => s.fuels.map((f) => f.fuelTypeId))),
  ].sort((a, b) => a.localeCompare(b));
  const inputs = {
    day: DAY,
    fuels: fuels.map((id) => ({ fuel_type_id: id, name: id })),
    tankers: problem.tankers.map((t) => ({ tanker_id: t.tankerId })),
  } as unknown as PlanningInputs;
  const planning = {
    problem,
    shown: new Map(
      problem.stations.map((s) => [
        s.stationId,
        { ...s, urgent: { fuelTypeId: s.fuels[0]?.fuelTypeId ?? '', levelL: 0 } },
      ]),
    ),
    tankRisks: new Map(
      problem.stations.flatMap((s) =>
        s.fuels.map((f) => [tankKey(s.stationId, f.fuelTypeId), f] as const),
      ),
    ),
    dataUnavailable: [],
  } as unknown as PlanningProblem;
  return planRows(inputs, planning, [], result);
}

/** The plan as the repository reads it: JSON columns through JSON, new IDs, everything pending. */
export function asStored(plan: NewPlan, problem: RoutingProblem): StoredPlan {
  const json = <T>(value: T) => JSON.parse(JSON.stringify(value)) as T;
  const tankers = new Map(problem.tankers.map((t) => [t.tankerId, t]));
  return {
    ...plan,
    unserved: json(plan.unserved),
    notes: json(plan.notes),
    plan_id: 'PL-1',
    delivery_day: DAY,
    kind: 'edited',
    parent_plan_id: 'PL-0',
    status: 'edited',
    version: 1,
    resource_version_id: 'RV-1',
    is_current: true,
    risks: [],
    routes: plan.routes.map((r, i) => {
      const tanker = tankers.get(r.tanker_id)!;
      return {
        ...r,
        compartment_plan: json(r.compartment_plan),
        segments: json(r.segments),
        route_id: `R-${i}`,
        driver_name: r.driver_id,
        home_warehouse_id: tanker.homeWarehouseId,
        compartment_sizes: new Map(tanker.compartments.map((c) => [c.position, c.sizeL])),
        stops: r.stops.map((s, j) => ({
          ...s,
          stop_id: `S-${i}-${j}`,
          station_name: s.station_id,
          decision_status: 'pending',
        })),
      };
    }),
  };
}

/** A result as it can be read back: the fuels in display order, and no count of the search. */
export function readable(result: RoutingResult): RoutingResult {
  return {
    ...result,
    routes: result.routes.map((r) => ({
      ...r,
      stops: r.stops.map((s) => ({
        ...s,
        quantities: [...s.quantities].sort((a, b) => a.fuelTypeId.localeCompare(b.fuelTypeId)),
      })),
    })),
    stats: { ...result.stats, evaluations: 0 },
  };
}
