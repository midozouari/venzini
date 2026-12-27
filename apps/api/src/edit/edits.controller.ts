import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { EditRequest, Limits, LimitsQuery, PlanView } from '@venzini/contracts';
import type { z } from 'zod';
import { Roles } from '../core/security/roles.decorator';
import { CurrentUser, type SessionUser } from '../core/security/session-user';
import { ZodResponse } from '../core/swagger/zod-response';
import { IdParam } from '../core/validation/id-param';
import { ZodBody } from '../core/validation/zod-body';
import { ApiZodQuery, ZodQuery } from '../core/validation/zod-query';
import { EditService } from './edit.service';

/** API-13 and API-14 Plan edits (SDD 5.6.4, FR-55 to FR-66, FR-75, UC-06). Manager only. */
@ApiTags('Plans')
@Controller('plans/:id')
export class EditsController {
  constructor(private readonly edits: EditService) {}

  @Roles('API-13')
  @Post('edits')
  @HttpCode(200)
  @ApiOperation({
    summary: 'API-13 Reorder a stop, move it, set its litres, or reset the plan (manager)',
    description:
      'Reorder and move: the trips they touch are calculated again and compared with the optimal plan; ' +
      'nothing is optimised. ' +
      'The first edit copies the optimal plan: the answer has a new plan ID. An overload is accepted, with ' +
      'RISK-01 and approval_blocked true. A stop dropped where it was changes nothing. An approved delivery ' +
      'whose tanker or arrival changes is pending again. Reset brings the optimal plan back. ' +
      'Quantity: a new optimal plan from the newest resources that delivers exactly these litres and every ' +
      'other quantity the manager set; 0 for every fuel takes the station off the plan. Above the maximum of ' +
      'API-14: 400 ERR-VAL-05a (tanker), 05b (tank) or 05c (warehouse). Without confirm_replace_route_edits ' +
      'on a plan with route edits: 400 ERR-VAL-01. No plan with these litres: 422 ERR-PLAN-03 naming the ' +
      'station, the fuel, the litres and the reason, or saying that the day of the plan is no longer one of the 7 ' +
      'forecast days. A second plan calculation of the same user, or a full queue: 429 ERR-API-02. 404 ERR-API-01 ' +
      'for an unknown plan, stop or route; 409 ERR-API-03 when the plan changed since it was read, 409 ' +
      'ERR-VAL-04 when it is decided; 422 WARN-EDIT-01 for a tanker of another warehouse, 422 ERR-PLAN-03 ' +
      'when a second trip would return after 22:00 or the plan is too old to be edited; 500 ERR-SYS-01 when ' +
      'the calculation fails. After any error the plan is as it was.',
  })
  @ApiParam({ name: 'id', description: 'ID of the current plan of its day', example: 'PL-2212' })
  @ZodResponse(200, PlanView, 'The plan after the edit')
  async edit(
    @IdParam('id') id: string,
    @CurrentUser() actor: SessionUser,
    @ZodBody(EditRequest, {
      reorder: {
        summary: 'Reorder a stop inside its trip',
        value: { kind: 'reorder', expected_version: 1, stop_id: 'S-07', position: 3 },
      },
      move: {
        summary: 'Move a station to another tanker of the same warehouse',
        value: {
          kind: 'move',
          expected_version: 1,
          stop_id: 'S-07',
          to_route_id: 'R-02',
          position: 2,
        },
      },
      quantity: {
        summary: 'Set the litres of a fuel at a stop',
        value: {
          kind: 'quantity',
          expected_version: 1,
          stop_id: 'S-07',
          fuel_type_id: 'P95',
          litres: 7000,
        },
      },
      reset: {
        summary: 'Back to the optimal plan',
        value: { kind: 'reset', expected_version: 2 },
      },
    })
    body: EditRequest,
  ): Promise<PlanView> {
    // Parsed with the contract, so only its fields ever leave the API.
    return PlanView.parse(await this.edits.edit(id, body, actor));
  }

  @Roles('API-14')
  @Get('limits')
  @ApiOperation({
    summary: 'API-14 The most litres of a fuel a stop can get (manager)',
    description:
      'The smallest of the room on the tanker, the free space of the tank and the stock left at the ' +
      'warehouse, with the one that sets it (BR-28). 404 ERR-API-01 for an unknown plan or stop, or a fuel ' +
      'not delivered there; 422 ERR-PLAN-03 when the plan is too old to be edited.',
  })
  @ApiParam({ name: 'id', description: 'Plan ID', example: 'PL-2212' })
  @ApiZodQuery(LimitsQuery)
  @ZodResponse(200, Limits, 'The maximum and its limits')
  async limits(
    @IdParam('id') id: string,
    @ZodQuery(LimitsQuery) query: z.infer<typeof LimitsQuery>,
  ): Promise<Limits> {
    return Limits.parse(await this.edits.limits(id, query.stop, query.fuel));
  }
}
