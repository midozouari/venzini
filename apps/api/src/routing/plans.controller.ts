import { Controller, Get, Post } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { GeneratePlanRequest, PlanDayQuery, PlanView } from '@venzini/contracts';
import type { z } from 'zod';
import { RateLimit } from '../core/security/rate-limit';
import { Roles } from '../core/security/roles.decorator';
import { CurrentUser, type SessionUser } from '../core/security/session-user';
import { ZodResponse } from '../core/swagger/zod-response';
import { IdParam } from '../core/validation/id-param';
import { ZodBody } from '../core/validation/zod-body';
import { ApiZodQuery, ZodQuery } from '../core/validation/zod-query';
import { PlanService } from './plan.service';

/** API-11, API-12 and API-P2 Plans (SDD 5.6.4, FR-25 to FR-42, FR-78, UC-05). Manager only. */
@ApiTags('Plans')
@Controller('plans')
export class PlansController {
  constructor(private readonly plans: PlanService) {}

  @Roles('API-11')
  @RateLimit('plan')
  @Post()
  @ApiOperation({
    summary: 'API-11 Generate the plan of a delivery day (manager)',
    description:
      "Builds the optimal plan from the day's latest resource version, at most 6 per minute per user, one " +
      'at a time. The previous current plan stays stored. The day must be one of the 7 forecast days (400 ' +
      'ERR-VAL-02). 422 ERR-PLAN-02 when no resources were saved for it, 422 ERR-PLAN-01 naming what is ' +
      'missing. Litres set by the manager are not kept. 429 ERR-API-02 while another plan of the same user is ' +
      'being calculated, or when 5 already wait. 409 ERR-VAL-04 when deliveries of the day are already ' +
      'decided, 409 ERR-API-03 when its plan changed during the calculation. 500 ERR-SYS-02 when the plan ' +
      'breaks a hard rule: it is neither stored nor shown.',
  })
  @ZodResponse(201, PlanView, 'The new plan')
  async generate(
    @CurrentUser() actor: SessionUser,
    @ZodBody(GeneratePlanRequest, {
      day: { summary: 'The first forecast day', value: { delivery_day: '2026-11-03' } },
    })
    body: z.infer<typeof GeneratePlanRequest>,
  ): Promise<PlanView> {
    // Parsed with the contract, so only its fields ever leave the API.
    return PlanView.parse(await this.plans.generate(body.delivery_day, actor));
  }

  @Roles('API-P2')
  @Get()
  @ApiOperation({
    summary: 'API-P2 Read the current plan of a delivery day (manager)',
    description:
      'resources_changed is true when newer resources were saved after the plan was made and it is not ' +
      'decided yet (FR-11). 404 ERR-API-01 when the day has no plan; 400 for a missing or malformed day.',
  })
  @ApiZodQuery(PlanDayQuery)
  @ZodResponse(200, PlanView, 'The current plan')
  async ofDay(@ZodQuery(PlanDayQuery) query: z.infer<typeof PlanDayQuery>): Promise<PlanView> {
    return PlanView.parse(await this.plans.ofDay(query.day));
  }

  @Roles('API-12')
  @Get(':id')
  @ApiOperation({
    summary: 'API-12 Read a plan by ID (manager)',
    description:
      'Any stored plan, also one that was replaced since. Costs are shown with 2 decimals and the total ' +
      'is the sum of the shown route costs (AC-16). 404 ERR-API-01 for an unknown ID.',
  })
  @ApiParam({ name: 'id', description: 'Plan ID', example: 'PL-2204' })
  @ZodResponse(200, PlanView, 'The plan')
  async byId(@IdParam('id') id: string): Promise<PlanView> {
    return PlanView.parse(await this.plans.byId(id));
  }
}
