import { Controller, HttpCode, Post } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import {
  PlanDecisionRequest,
  PlanDecisionResponse,
  StopDecisionRequest,
  StopDecisionResponse,
} from '@venzini/contracts';
import { CorrelationId } from '../core/logging/correlation';
import { Roles } from '../core/security/roles.decorator';
import { CurrentUser, type SessionUser } from '../core/security/session-user';
import { ZodResponse } from '../core/swagger/zod-response';
import { IdParam } from '../core/validation/id-param';
import { ZodBody } from '../core/validation/zod-body';
import { DecisionService } from './decision.service';

const PLAN_ID = {
  name: 'id',
  description: 'ID of the current plan of its day',
  example: 'PL-2212',
};

/** API-15 and API-16 Decisions (SDD 5.6.5, FR-69 to FR-72, FR-77, FR-80, FR-82, UC-07). Manager only (BR-01). */
@ApiTags('Decisions')
@Controller('plans/:id')
export class DecisionsController {
  constructor(private readonly decisions: DecisionService) {}

  @Roles('API-15')
  @Post('stops/:stopId/decision')
  @HttpCode(200)
  @ApiOperation({
    summary: 'API-15 Approve or reject one delivery (manager)',
    description:
      'Approve: the delivery is final. Reject: the day is planned again without the station, as a new plan; ' +
      'approvals whose tanker, litres and arrival did not change are kept, the others are pending again, and ' +
      '`no_longer_served` lists the approved deliveries the new plan leaves out. Route edits are replaced. The ' +
      'last decision closes the day: the plan is decided and its resources are locked. Every decision adds one ' +
      'entry to the decision log, in the same transaction. 409 ERR-PLAN-04 to approve on an overloaded tanker; ' +
      '409 ERR-VAL-04 when the delivery or the plan is already decided; 409 ERR-API-03 when the plan changed ' +
      'since it was read; 422 ERR-PLAN-03 when no plan is possible without the station, or when its day is no ' +
      'longer one of the 7 forecast days; 404 ERR-API-01 for an unknown plan or delivery; 429 ERR-API-02 ' +
      'for a second plan calculation of the same user or a full queue; 500 ERR-SYS-04 when the decision cannot be ' +
      'saved. After any error nothing was changed.',
  })
  @ApiParam(PLAN_ID)
  @ApiParam({ name: 'stopId', description: 'ID of the delivery in this plan', example: 'S-07' })
  @ZodResponse(200, StopDecisionResponse, 'The decision, the current plan and the log entry')
  async decideStop(
    @IdParam('id') id: string,
    @IdParam('stopId') stopId: string,
    @CurrentUser() actor: SessionUser,
    @CorrelationId() correlationId: string,
    @ZodBody(StopDecisionRequest, {
      approve: {
        summary: 'Approve the delivery',
        value: { decision: 'approve', expected_version: 1 },
      },
      reject: {
        summary: 'Reject it, with a note',
        value: {
          decision: 'reject',
          expected_version: 1,
          note: 'Station closed for works on 3 Nov.',
        },
      },
    })
    body: StopDecisionRequest,
  ): Promise<StopDecisionResponse> {
    return StopDecisionResponse.parse(
      await this.decisions.decideStop(id, stopId, body, { actor, correlationId }),
    );
  }

  @Roles('API-16')
  @Post('decision')
  @HttpCode(200)
  @ApiOperation({
    summary: 'API-16 Approve or reject every pending delivery of the plan (manager)',
    description:
      'Deliveries already decided keep their status. The plan is then decided and the resources of the day are ' +
      'locked. Reject all makes no new plan: the stations are not dispatched. One log entry per delivery plus one ' +
      'for the plan. 409 ERR-PLAN-04 to approve while any tanker is overloaded; 409 ERR-VAL-04 when the plan is ' +
      'decided or has no delivery to decide; 409 ERR-API-03 when it changed since it was read; 404 ERR-API-01 ' +
      'for an unknown plan; 500 ERR-SYS-04 when the decision cannot be saved. After any error nothing was changed.',
  })
  @ApiParam(PLAN_ID)
  @ZodResponse(200, PlanDecisionResponse, 'The decided plan and the log entries')
  async decidePlan(
    @IdParam('id') id: string,
    @CurrentUser() actor: SessionUser,
    @CorrelationId() correlationId: string,
    @ZodBody(PlanDecisionRequest, {
      approve_all: {
        summary: 'Approve every pending delivery',
        value: { decision: 'approve_all', expected_version: 1 },
      },
      reject_all: {
        summary: 'Reject every pending delivery',
        value: { decision: 'reject_all', expected_version: 1 },
      },
    })
    body: PlanDecisionRequest,
  ): Promise<PlanDecisionResponse> {
    return PlanDecisionResponse.parse(
      await this.decisions.decidePlan(id, body, { actor, correlationId }),
    );
  }
}
