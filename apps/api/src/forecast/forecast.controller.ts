import { Controller, Get, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Forecast, ForecastQuery, ForecastTotals, TotalsQuery } from '@venzini/contracts';
import type { IncomingMessage } from 'node:http';
import type { z } from 'zod';
import { VenziniError } from '../core/errors/venzini-error';
import { routeOf } from '../core/logging/logging.module';
import { Roles } from '../core/security/roles.decorator';
import { SecurityLog } from '../core/security/security-log';
import { CurrentUser, type SessionUser } from '../core/security/session-user';
import { ZodResponse } from '../core/swagger/zod-response';
import { ApiZodQuery, ZodQuery } from '../core/validation/zod-query';
import { ForecastService } from './forecast.service';

/**
 * API-10 Forecast and API-19 Totals (SDD 5.6.4, FR-17 to FR-23, FR-83, FR-85, UC-03): the 7-day forecast
 * of one station and fuel with its factors and sentences, and the totals of a fuel. Manager; the
 * dispatcher reads warehouse totals only (D-17); the admin has no access.
 */
@ApiTags('Forecasts')
@Controller('forecasts')
export class ForecastController {
  constructor(
    private readonly forecasts: ForecastService,
    private readonly security: SecurityLog,
  ) {}

  @Roles('API-19')
  @Get('totals')
  @ApiOperation({
    summary: 'API-19 Forecast totals of a fuel (manager; dispatcher: warehouse level only)',
    description:
      'Totals of the forecasts of every active station with a tank of the fuel at the latest sales date ' +
      '(FR-85): per day the total litres, the band (sum of the lows, sum of the highs) and the uncertain ' +
      'share (uncertain litres ÷ total × 100). level=network: one group; level=warehouse: one group per ' +
      'serving warehouse (or only `warehouse`), plus for a manager a group with warehouse_id null for ' +
      'stations without a serving warehouse. Stations without usable sales are excluded with ' +
      'ERR-DATA-01 (a dispatcher gets only their count, D-17). 403 ERR-AUTH-04 for a dispatcher at ' +
      'network level; 400 ERR-VAL-02 for `warehouse` with level=network; 404 ERR-API-01 for an unknown ' +
      'fuel or warehouse.',
  })
  @ApiZodQuery(TotalsQuery)
  @ZodResponse(200, ForecastTotals, 'The totals of the fuel')
  async totals(
    @Req() req: IncomingMessage,
    @CurrentUser() user: SessionUser,
    @ZodQuery(TotalsQuery) query: z.infer<typeof TotalsQuery>,
  ): Promise<ForecastTotals> {
    const manager = user.role === 'manager';
    if (query.level === 'network' && !manager) {
      // D-17: the dispatcher never reads network totals.
      this.security.write('warn', 'access.forbidden', {
        user_id: user.id,
        role: user.role,
        method: req.method ?? 'GET',
        route: routeOf(req),
      });
      throw new VenziniError('ERR-AUTH-04');
    }
    return ForecastTotals.parse(await this.forecasts.totals({ ...query, stationLevel: manager }));
  }

  @Roles('API-10')
  @Get()
  @ApiOperation({
    summary: 'API-10 Forecast of one station and fuel (manager)',
    description:
      'The 7-day forecast from the reference date (by default the latest sales date; allowed back to ' +
      '364 days before it): daily litres, confidence and 80% band, the overall confidence, the uncertain ' +
      'flag and its reason (BR-27), the factors by impact with their sentences (ALG-08), and the last 7 ' +
      'days of sales. The same inputs reuse the stored forecast (NFR-13). The tank level factor is shown ' +
      'for the default reference date only. 400 ERR-VAL-02 for a date out of range; 404 ERR-API-01 for ' +
      'an unknown or inactive station or a fuel it has no tank of; 422 ERR-DATA-01 when no station has ' +
      'usable sales.',
  })
  @ApiZodQuery(ForecastQuery)
  @ZodResponse(200, Forecast, 'The forecast')
  async forecast(@ZodQuery(ForecastQuery) query: z.infer<typeof ForecastQuery>): Promise<Forecast> {
    return Forecast.parse(await this.forecasts.forecast(query));
  }
}
