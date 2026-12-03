import { Injectable, Logger } from '@nestjs/common';
import { type WeatherDay, type WeatherProvider, WeatherValue } from '@venzini/contracts';
import { PrismaService } from '../../core/prisma/prisma.service';
import { dayRange, fromDbDate, toDbDate } from '../dates';

/**
 * SimulatedWeatherAdapter (IF-WEATHER, SDD 5.6.6): the external_factor rows of kind weather written by
 * the seed. A day without a usable weather row, or an area without weather at all, is "not available"
 * (ERR-AI-02, input weather): the forecast lowers its confidence; it is never an error.
 */
@Injectable()
export class SimulatedWeatherAdapter implements WeatherProvider {
  private readonly logger = new Logger(SimulatedWeatherAdapter.name);

  constructor(private readonly prisma: PrismaService) {}

  async daily(area: string, from: string, to: string): Promise<WeatherDay[]> {
    const days = dayRange(from, to);
    if (days.length === 0) return [];
    const rows = await this.prisma.externalFactor.findMany({
      where: { area, kind: 'weather', factor_date: { gte: toDbDate(from), lte: toDbDate(to) } },
    });
    const byDate = new Map<string, unknown>(rows.map((r) => [fromDbDate(r.factor_date), r.value]));
    return days.map((date): WeatherDay => {
      const stored = byDate.get(date);
      const value = stored === undefined ? null : WeatherValue.safeParse(stored);
      if (value?.success) return { date, available: true, ...value.data };
      if (value) this.logger.warn(`Weather row of ${date} (${area}) has an invalid value; ignored`);
      return { date, available: false, code: 'ERR-AI-02', input: 'weather' };
    });
  }
}
