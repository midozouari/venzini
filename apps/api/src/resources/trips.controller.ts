import { Controller, Param, Patch } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Trip, UpdateTripRequest } from '@venzini/contracts';
import { Roles } from '../core/security/roles.decorator';
import { CurrentUser, type SessionUser } from '../core/security/session-user';
import { ZodResponse } from '../core/swagger/zod-response';
import { ZodBody } from '../core/validation/zod-body';
import { TripService } from './trip.service';

/**
 * API-08 Trips (SDD 5.6.3, SEQ-08, SM-03; FR-79, FR-84, BR-29): the dispatcher records actual trip times
 * or cancels a planned trip. Manager and admin have no write access (FR-04).
 */
@ApiTags('Trips')
@Controller('trips')
export class TripsController {
  constructor(private readonly trips: TripService) {}

  @Roles('API-08')
  @Patch(':routeId')
  @ApiOperation({
    summary: 'API-08 Record trip times or cancel a trip (dispatcher)',
    description:
      'Times: one or both of actual_departure and actual_return. A departure sets the trip to departed, ' +
      'a return to returned and stores the gap to the estimate (FR-84); a time can be corrected until ' +
      'the return is recorded. The departure and the return cannot be in the future, and the return ' +
      'must be after the departure (400 ERR-VAL-02 naming the field). Cancel: {"cancel": true, "reason"} ' +
      '(up to 200 characters), only while the trip is planned. 404 ERR-API-01 for an unknown trip; 409 ' +
      'ERR-VAL-04 when its plan is not decided, it has no approved stop, or it is returned or cancelled ' +
      '(read-only, SM-03). Never blocked by the day lock.',
  })
  @ApiParam({ name: 'routeId', description: 'Route (trip) ID', example: 'R-09' })
  @ZodResponse(200, Trip, 'The trip after the change')
  async update(
    @CurrentUser() actor: SessionUser,
    @Param('routeId') routeId: string,
    @ZodBody(UpdateTripRequest) body: UpdateTripRequest,
  ): Promise<Trip> {
    // Parsed with the contract, so only its fields ever leave the API.
    return Trip.parse(await this.trips.update(routeId, body, actor));
  }
}
