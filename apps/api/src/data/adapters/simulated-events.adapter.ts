import { Injectable, Logger } from '@nestjs/common';
import { EventValue, type EventsProvider, type LocalEvent } from '@venzini/contracts';
import { PrismaService } from '../../core/prisma/prisma.service';
import { fromDbDate, toDbDate } from '../dates';

/**
 * SimulatedEventsAdapter (IF-EVENTS, SDD 5.6.6): the external_factor rows of kind event written by the
 * seed, in date order. A day without event is simply not listed (impact 0%, not an error).
 */
@Injectable()
export class SimulatedEventsAdapter implements EventsProvider {
  private readonly logger = new Logger(SimulatedEventsAdapter.name);

  constructor(private readonly prisma: PrismaService) {}

  async events(area: string, from: string, to: string): Promise<LocalEvent[]> {
    const start = toDbDate(from);
    const end = toDbDate(to);
    if (end < start) return [];
    const rows = await this.prisma.externalFactor.findMany({
      where: { area, kind: 'event', factor_date: { gte: start, lte: end } },
      orderBy: { factor_date: 'asc' },
    });
    return rows.flatMap((r) => {
      const date = fromDbDate(r.factor_date);
      const value = EventValue.safeParse(r.value);
      if (value.success) return [{ date, ...value.data }];
      this.logger.warn(`Event row of ${date} (${area}) has an invalid value; ignored`);
      return [];
    });
  }
}
