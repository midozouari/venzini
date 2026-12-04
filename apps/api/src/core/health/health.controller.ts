import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { API_BASE_PATH, Health } from '@venzini/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { Roles } from '../security/roles.decorator';
import { ZodResponse } from '../swagger/zod-response';

/** Full route of API-P4; successful calls are not written to the request log (decided in P1-T5). */
export const HEALTH_ROUTE = `${API_BASE_PATH}/health`;

/** How long the database check may take before it counts as down. */
const DATABASE_CHECK_MS = 1000;

/** API-P4 (SDD 5.6.2, 5.11.4): the container health check. Public. */
@ApiTags('Core')
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Roles('API-P4')
  @Get()
  @ApiOperation({
    summary: 'API-P4 Container health check (public)',
    description:
      'Always 200 while the API runs (SRS 9). "database" says whether a quick check answered within 1 s.',
  })
  @ZodResponse(200, Health, 'The API is up')
  async health(): Promise<Health> {
    return { status: 'ok', database: (await this.databaseAnswers()) ? 'up' : 'down' };
  }

  /** SELECT 1 with a 1 s limit, so a stopped database never makes the health check hang. */
  private async databaseAnswers(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<false>((done) => {
      timer = setTimeout(() => done(false), DATABASE_CHECK_MS);
    });
    try {
      return await Promise.race([this.prisma.$queryRaw`SELECT 1`.then(() => true), timeout]);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}
