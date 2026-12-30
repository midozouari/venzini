import { Injectable } from '@nestjs/common';
import { PlanView } from '@venzini/contracts';
import { PrismaService } from '../core/prisma/prisma.service';
import type { ParameterResult } from '../data/data.types';
import { toDbDate } from '../data/dates';
import { DistanceMatrixService } from '../data/distance-matrix.service';
import { ReferenceDataRepository } from '../data/reference-data.repository';
import type { MissingData } from '../explanation/plan-reasons';
import { addDays } from '../forecast/engine/stat/days';
import type { Prisma } from '../generated/prisma/client';
import { ResourceService } from '../resources/resource.service';
import type { RoutingParams } from './engine/routing-types';
import { PlanConstraints } from './plan-inputs';
import { PlanRepository } from './plan.repository';
import type { PlanningInputs } from './planning-problem';

const PARAMETERS = ['unloading_base_min', 'unloading_min_per_1000l', 'fuel_price_usd_per_l'];

/** The unloading times are needed for every arrival; without the price only the cost is empty (ERR-DATA-03). */
function routingParams([base, perThousand, price]: ParameterResult[]): RoutingParams {
  // PlanMaker asks missingData() first, so this is a parameter removed in between.
  if (!base?.available || !perThousand?.available)
    throw new Error('The unloading time parameters are missing (TBL-26)');
  return {
    unloadingBaseMin: base.value,
    unloadingMinPer1000L: perThousand.value,
    fuelPriceUsdPerL: price?.available ? price.value : null,
  };
}

/**
 * Everything a plan generation reads, from one snapshot (API-11, SDD SEQ-02): a short read-only REPEATABLE
 * READ transaction, closed before the forecasts and the calculation. One query after another: a
 * transaction has a single connection.
 */
@Injectable()
export class PlanningInputRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceDataRepository,
    private readonly distances: DistanceMatrixService,
    private readonly resources: ResourceService,
    private readonly plans: PlanRepository,
  ) {}

  /**
   * Without the unloading times no plan can be calculated, whatever else is there: then everything else that is
   * missing too, for ERR-PLAN-01. Empty when they are known. A station without its data is no reason (FR-14).
   */
  async missingData(now: Date): Promise<MissingData[]> {
    const times = await this.reference.parameters(PARAMETERS.slice(0, 2), now);
    if (times.every((t) => t.available)) return [];
    const there: [MissingData, unknown][] = [
      ['stations', (await this.reference.stations({ status: 'active' }))[0]],
      ['warehouses', (await this.reference.warehouses({ status: 'active' }))[0]],
      ['tankers', (await this.reference.tankers({}))[0]],
      ['drivers', (await this.reference.drivers({}))[0]],
      ['sales history', await this.reference.latestSalesDate()],
      ['unloading times', null],
    ];
    return there.filter(([, found]) => !found).map(([name]) => name);
  }

  /** `firstDay` is day 1 of the forecasts; `now` picks the parameter values in force (D-20). */
  read(day: string, firstDay: string, now: Date): Promise<PlanningInputs> {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        return {
          day,
          firstDay,
          stations: await this.reference.stations({ status: 'active' }, tx),
          warehouses: await this.reference.warehouses({ status: 'active' }, tx),
          tankers: await this.reference.tankers({}, tx),
          drivers: await this.reference.drivers({}, tx),
          fuels: await this.reference.fuelTypes(tx),
          params: routingParams(await this.reference.parameters(PARAMETERS, now, tx)),
          distances: await this.distances.entries(tx),
          resources: await this.resources.latestVersion(day, tx),
          current: await this.plans.current(day, tx),
          carriedOver: await this.carriedOver(addDays(day, -1), tx),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  /**
   * Eq. 16, FR-25: the stations the day before left unserved. Only from its current plan, and only when it
   * is decided: a draft was never carried out (BR-01). A station that received one of its two fuels was
   * visited, so it is not carried over (Entry 119), nor is one the manager rejected (P7: TPL-UNS-02 promises
   * nothing for the next day, unlike TPL-UNS-01).
   */
  private async carriedOver(
    dayBefore: string,
    tx: Prisma.TransactionClient,
  ): Promise<ReadonlySet<string>> {
    const plan = await tx.plan.findFirst({
      where: { delivery_day: toDbDate(dayBefore), is_current: true, status: 'decided' },
      select: { unserved: true, constraints: true, stops: { select: { station_id: true } } },
    });
    if (!plan) return new Set();
    const { rejected } = PlanConstraints.parse(plan.constraints);
    const settled = new Set([...plan.stops, ...rejected].map((s) => s.station_id));
    return new Set(
      PlanView.shape.unserved
        .parse(plan.unserved)
        .map((u) => u.station_id)
        .filter((id) => !settled.has(id)),
    );
  }
}
