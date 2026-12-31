import { isDeepStrictEqual } from 'node:util';
import { Injectable } from '@nestjs/common';
import { PlanNotes, PlanView, Route } from '@venzini/contracts';
import { z } from 'zod';
import { PrismaService } from '../core/prisma/prisma.service';
import { fromDbDate, toDbDate } from '../data/dates';
import type { Prisma } from '../generated/prisma/client';
import type { NewPlan, NewRoute, NewStop } from './plan-rows';
import { PlanConstraints, PlanInputs } from './plan-inputs';
import type { PlanSums, StoredPlan, StoredRoute, StoredStop } from './plan-view';
import { storedRows } from './stored-result';
import type { CurrentPlan } from './planning-problem';
import { tripKey } from './engine/network';
import type { RoutingProblem } from './engine/routing-types';

const StoredCompartments = z.array(
  Route.shape.load.shape.compartments.element.omit({ size_l: true }),
);
const RiskAffected = PlanView.shape.risks.element.shape.affected;
const ModelVersions = z.record(z.string(), z.string());
const RiskKind = PlanView.shape.risks.element.shape.type;

/** What the service adds to the calculated rows (TBL-18). */
export interface PlanHeader extends Pick<
  StoredPlan,
  'kind' | 'parent_plan_id' | 'status' | 'version'
> {
  delivery_day: string;
  resource_version_id: string;
  data_version: string;
  model_versions: Record<string, string>;
  created_by: string;
  created_at: Date;
  /** The problem the plan was calculated from (plan.inputs). */
  inputs: RoutingProblem;
  constraints: PlanConstraints;
}

/** What an edit, a limit or a re-plan starts from, besides the rows of the plan. */
export interface PlanBasis {
  /** Null for a plan made before the column: it cannot be edited (docs/phase-7-plan.md, Q5). */
  inputs: RoutingProblem | null;
  constraints: PlanConstraints;
  data_version: string;
  model_versions: Record<string, string>;
}

/** The unique key of a trip in its plan. */
const keyOf = (r: Pick<NewRoute, 'tanker_id' | 'trip_no'>) => tripKey(r.tanker_id, r.trip_no);

/** IDs are a prefix and a number padded to a minimum width: the shorter one is the older one. */
export const byId = (a: string, b: string) => a.length - b.length || a.localeCompare(b);

/** PlanRepository (MOD-ROUTE, SDD 5.2): the plan tables TBL-18 to TBL-21, and a read of TBL-22 risk. */
@Injectable()
export class PlanRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** The write transaction (NFR-26): the plan is stored whole or not at all. */
  transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work);
  }

  /** One snapshot for the reads of a plan, so an edit never shows half (one query after another). */
  snapshot<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work, { isolationLevel: 'RepeatableRead' });
  }

  /** The current plan of a day (DE-15: at most one), or null. */
  current(day: string, db: Prisma.TransactionClient = this.prisma): Promise<CurrentPlan | null> {
    return db.plan.findFirst({
      where: { delivery_day: toDbDate(day), is_current: true },
      select: { plan_id: true, version: true, status: true },
    });
  }

  /**
   * Replaces the day's current plan: the old one stays stored with is_current = false (API-11). The IDs
   * come from the database sequences in one query, so every table is written with one INSERT.
   */
  async replaceCurrent(
    tx: Prisma.TransactionClient,
    header: PlanHeader,
    plan: NewPlan,
  ): Promise<string> {
    const delivery_day = toDbDate(header.delivery_day);
    const stops = plan.routes.flatMap((route, r) => route.stops.map((stop) => ({ stop, r })));
    const [ids] = await tx.$queryRaw<{ plan_id: string; routes: string[]; stops: string[] }[]>`
      SELECT next_plan_id() AS plan_id,
             ARRAY(SELECT next_route_id() FROM generate_series(1, ${plan.routes.length}::int)) AS routes,
             ARRAY(SELECT next_stop_id() FROM generate_series(1, ${stops.length}::int)) AS stops`;
    const { plan_id, routes: routeIds, stops: stopIds } = ids!;

    await this.retireCurrent(header.delivery_day, tx);
    const { routes, ...rows } = plan;
    // The database refuses new rows in a decided plan (P2-T4), so that status comes last.
    const decided = header.status === 'decided';
    await tx.plan.create({
      data: {
        ...header,
        ...rows,
        status: decided ? 'partly_decided' : header.status,
        delivery_day,
        plan_id,
        is_current: true,
        notes: PlanNotes.parse(plan.notes),
        inputs: PlanInputs.parse(header.inputs),
        constraints: PlanConstraints.parse(header.constraints),
      },
    });
    await tx.route.createMany({
      data: routes.map(({ stops: _stops, ...route }, r) => ({
        ...route,
        plan_id,
        route_id: routeIds[r]!,
      })),
    });
    await tx.stop.createMany({
      data: stops.map(({ stop: { quantities: _quantities, ...stop }, r }, s) => ({
        ...stop,
        plan_id,
        route_id: routeIds[r]!,
        stop_id: stopIds[s]!,
      })),
    });
    await tx.stopQuantity.createMany({
      data: stops.flatMap(({ stop }, s) =>
        stop.quantities.map((q) => ({ ...q, stop_id: stopIds[s]! })),
      ),
    });
    if (decided) await tx.plan.updateMany({ where: { plan_id }, data: { status: 'decided' } });
    return plan_id;
  }

  /** SM-02: the manager's decision on stops of the plan (API-15, API-16). */
  async decideStops(
    tx: Prisma.TransactionClient,
    plan_id: string,
    stopIds: readonly string[],
    decision_status: 'approved' | 'rejected',
    decided_at: Date,
  ): Promise<void> {
    await tx.stop.updateMany({
      where: { plan_id, stop_id: { in: [...stopIds] } },
      data: { decision_status, decided_at },
    });
  }

  /** SM-01. After `decided` the database refuses any other change of the plan, so this comes last. */
  async setStatus(
    tx: Prisma.TransactionClient,
    plan_id: string,
    header: Partial<Pick<StoredPlan, 'status' | 'version'>>,
  ): Promise<void> {
    await tx.plan.updateMany({ where: { plan_id }, data: header });
  }

  /** The day's current plan stays stored, but is no longer the current one. */
  async retireCurrent(day: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.plan.updateMany({
      where: { delivery_day: toDbDate(day), is_current: true },
      data: { is_current: false },
    });
  }

  /**
   * Changes a stored plan in place to `rows`, with the same trips and stations, and makes it the current plan
   * of its day. Only the trips and stops that differ are written; quantities never change here.
   */
  async update(
    tx: Prisma.TransactionClient,
    stored: StoredPlan,
    rows: NewPlan,
    header: Pick<StoredPlan, 'status' | 'version'>,
  ): Promise<void> {
    const { plan_id } = stored;
    const { total_km, total_minutes, total_litres, total_cost_usd } = rows;
    await tx.plan.updateMany({
      where: { plan_id },
      data: {
        ...header,
        is_current: true,
        total_km,
        total_minutes,
        total_litres,
        total_cost_usd,
      },
    });
    const old = storedRows(stored);
    const oldRoutes = new Map(old.routes.map((r) => [keyOf(r), r]));
    const routeIds = new Map(stored.routes.map((r) => [keyOf(r), r.route_id]));
    const oldStops = new Map(
      stored.routes.flatMap((r, i) =>
        r.stops.map((s, j) => [
          s.station_id,
          { stop_id: s.stop_id, trip: keyOf(r), row: old.routes[i]!.stops[j]! },
        ]),
      ),
    );
    for (const { stops, ...route } of rows.routes) {
      const trip = keyOf(route);
      const route_id = routeIds.get(trip)!;
      const { stops: _stops, ...oldRoute } = oldRoutes.get(trip)!;
      if (!isDeepStrictEqual(route, oldRoute))
        await tx.route.updateMany({ where: { route_id }, data: route });
      for (const stop of stops) {
        const was = oldStops.get(stop.station_id)!;
        if (was.trip !== trip || !isDeepStrictEqual(stop, was.row))
          await this.moveStop(tx, was.stop_id, route_id, stop);
      }
    }
  }

  private async moveStop(
    tx: Prisma.TransactionClient,
    stop_id: string,
    route_id: string,
    { stop_order, est_arrival, wait_min, decision_status, decided_at }: NewStop,
  ): Promise<void> {
    await tx.stop.updateMany({
      where: { stop_id },
      data: { route_id, stop_order, est_arrival, wait_min, decision_status, decided_at },
    });
  }

  /** The totals of a plan and its route costs, for the comparison with the plan edited from it. */
  sums(planId: string, tx: Prisma.TransactionClient): Promise<PlanSums> {
    return tx.plan
      .findUniqueOrThrow({
        where: { plan_id: planId },
        select: {
          total_km: true,
          total_minutes: true,
          total_cost_usd: true,
          routes: { select: { cost_usd: true } },
        },
      })
      .then((p) => ({
        total_km: p.total_km.toNumber(),
        total_minutes: p.total_minutes,
        total_cost_usd: p.total_cost_usd?.toNumber() ?? null,
        routes: p.routes.map((r) => ({ cost_usd: r.cost_usd?.toNumber() ?? null })),
      }));
  }

  /** What the plan was calculated from and what the manager fixed; null when there is no such plan. */
  async basis(planId: string, tx: Prisma.TransactionClient): Promise<PlanBasis | null> {
    const plan = await tx.plan.findUnique({
      where: { plan_id: planId },
      select: { inputs: true, constraints: true, data_version: true, model_versions: true },
    });
    if (!plan) return null;
    return {
      inputs: plan.inputs === null ? null : PlanInputs.parse(plan.inputs),
      constraints: PlanConstraints.parse(plan.constraints),
      data_version: plan.data_version,
      model_versions: ModelVersions.parse(plan.model_versions),
    };
  }

  /** A plan with its routes (tanker, then trip), stops (in order), quantities and risks; or null. */
  async find(planId: string, tx: Prisma.TransactionClient): Promise<StoredPlan | null> {
    // The inputs are large and only basis() needs them.
    const plan = await tx.plan.findUnique({
      where: { plan_id: planId },
      omit: { inputs: true },
    });
    if (!plan) return null;
    const stopsOf = await this.stops(planId, tx);
    const risks = await tx.risk.findMany({ where: { plan_id: planId } });
    risks.sort((a, b) => byId(a.risk_id, b.risk_id));
    return {
      plan_id: plan.plan_id,
      delivery_day: fromDbDate(plan.delivery_day),
      kind: plan.kind,
      parent_plan_id: plan.parent_plan_id,
      status: plan.status,
      version: plan.version,
      resource_version_id: plan.resource_version_id,
      is_current: plan.is_current,
      time_limited: plan.time_limited,
      unserved: PlanView.shape.unserved.parse(plan.unserved),
      notes: PlanNotes.parse(plan.notes),
      total_km: plan.total_km.toNumber(),
      total_minutes: plan.total_minutes,
      total_litres: plan.total_litres,
      total_cost_usd: plan.total_cost_usd?.toNumber() ?? null,
      routes: await this.routes(planId, stopsOf, tx),
      risks: risks.map((r) => ({
        risk_id: r.risk_id,
        type: RiskKind.parse(r.type),
        severity: r.severity,
        blocks_approval: r.blocks_approval,
        affected: RiskAffected.parse(r.affected),
        reason: r.reason,
      })),
    };
  }

  private async routes(
    planId: string,
    stopsOf: ReadonlyMap<string, StoredStop[]>,
    tx: Prisma.TransactionClient,
  ): Promise<StoredRoute[]> {
    const rows = await tx.route.findMany({
      where: { plan_id: planId },
      include: { tanker: { include: { compartments: true } } },
      orderBy: [{ tanker_id: 'asc' }, { trip_no: 'asc' }],
    });
    const drivers = await tx.driver.findMany({
      where: { driver_id: { in: rows.map((r) => r.driver_id) } },
      select: { driver_id: true, full_name: true },
    });
    const nameOf = new Map(drivers.map((d) => [d.driver_id, d.full_name]));
    return rows.map((r) => ({
      route_id: r.route_id,
      tanker_id: r.tanker_id,
      trip_no: r.trip_no,
      driver_id: r.driver_id,
      driver_name: nameOf.get(r.driver_id)!,
      home_warehouse_id: r.tanker.home_warehouse_id,
      compartment_sizes: new Map(r.tanker.compartments.map((c) => [c.position, c.size_l])),
      color: Route.shape.color.parse(r.color),
      compartment_plan: StoredCompartments.parse(r.compartment_plan),
      segments: Route.shape.segments.parse(r.segments),
      est_departure: r.est_departure,
      est_return: r.est_return,
      km: r.km.toNumber(),
      minutes: r.minutes,
      litres: r.litres,
      cost_usd: r.cost_usd?.toNumber() ?? null,
      stops: stopsOf.get(r.route_id) ?? [],
    }));
  }

  /** The stops of a plan by route ID, each with its quantities in fuel display order. */
  private async stops(
    planId: string,
    tx: Prisma.TransactionClient,
  ): Promise<Map<string, StoredStop[]>> {
    const rows = await tx.stop.findMany({
      where: { plan_id: planId },
      include: { station: { select: { name: true } } },
      orderBy: { stop_order: 'asc' },
    });
    const quantities = await tx.stopQuantity.findMany({
      where: { stop: { plan_id: planId } },
      orderBy: { fuel_type: { display_order: 'asc' } },
    });
    const byRoute = new Map<string, StoredStop[]>();
    for (const s of rows) {
      const stop: StoredStop = {
        stop_id: s.stop_id,
        station_id: s.station_id,
        station_name: s.station.name,
        stop_order: s.stop_order,
        est_arrival: s.est_arrival,
        wait_min: s.wait_min,
        priority_rank: s.priority_rank,
        risk_level: s.risk_level,
        hours_to_stockout: s.hours_to_stockout?.toNumber() ?? null,
        uncertain: s.uncertain,
        reason: s.reason,
        quantities: quantities
          .filter((q) => q.stop_id === s.stop_id)
          .map(({ fuel_type_id, recommended_l, final_l }) => ({
            fuel_type_id,
            recommended_l,
            final_l,
          })),
        decision_status: s.decision_status,
        decided_at: s.decided_at,
      };
      byRoute.set(s.route_id, [...(byRoute.get(s.route_id) ?? []), stop]);
    }
    return byRoute;
  }
}
