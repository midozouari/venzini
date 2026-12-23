import { Injectable } from '@nestjs/common';
import type { PlanStatus } from '@venzini/contracts';
import { PrismaService } from '../core/prisma/prisma.service';
import { toDbDate } from '../data/dates';

/**
 * The status of the day's current plan for the API-09 KPIs (TBL-18, owned by ROUTE). A plain read-only
 * query, as ResourcesModule reads the trip columns of route (SDD 5.4): RoutingModule depends on RiskModule,
 * so importing it here would close a cycle (docs/sdd-deviations.md, P5-T6).
 */
@Injectable()
export class PlanStatusRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Null when the day has no current plan. One current plan per day (partial unique index, DE-15). */
  async currentStatus(day: string): Promise<PlanStatus | null> {
    const plan = await this.prisma.plan.findFirst({
      where: { delivery_day: toDbDate(day), is_current: true },
      select: { status: true },
    });
    return plan?.status ?? null;
  }
}
