import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Network, NetworkQuery } from '@venzini/contracts';
import type { z } from 'zod';
import { Roles } from '../core/security/roles.decorator';
import { ZodResponse } from '../core/swagger/zod-response';
import { ApiZodQuery, ZodQuery } from '../core/validation/zod-query';
import { RiskService } from './risk.service';

/**
 * API-09 Network overview (SDD 5.6.4, FR-14 to FR-16, FR-24, FR-27, UC-03, UI-02). Manager only.
 */
@ApiTags('Network')
@Controller('network')
export class NetworkController {
  constructor(private readonly risk: RiskService) {}

  @Roles('API-09')
  @Get()
  @ApiOperation({
    summary: 'API-09 Network overview (manager)',
    description:
      'Every active station with its tanks, the active warehouses, the KPIs, the stockout alerts and the ' +
      'stations whose data is unavailable. `day` (default: the latest sales date + 1) selects only the ' +
      "resources and the plan status of that day (tankers_available, tankers_total, warehouse_stock from the day's " +
      'latest resource version; plan_status of its current plan, null when there is none). Levels, risks, ' +
      'alerts and high_risk_stations always describe the present, because the tank level is only known ' +
      'now: they use the forecasts at the default reference date. as_of is the oldest level reading ' +
      'shown (the request time when no level is known). Risk levels (BR-26) use the exact time to ' +
      'stockout; hours_to_stockout is rounded down to 0.1 h and the alert sentences to whole hours. A ' +
      'tank without a level or forecast has no risk; its station keeps the risk of its other tanks and is ' +
      'also listed in data_unavailable (ERR-DATA-01). No resources for the day: tankers_available 0, ' +
      'warehouse_stock empty, tankers_total the active tankers. 400 ERR-VAL-02 for a malformed day.',
  })
  @ApiZodQuery(NetworkQuery)
  @ZodResponse(200, Network, 'The network overview')
  async get(@ZodQuery(NetworkQuery) query: z.infer<typeof NetworkQuery>): Promise<Network> {
    return Network.parse(await this.risk.network(query.day));
  }
}
