import { Controller, Get, Patch } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Trip, TripList, TripsQuery, UpdateTripRequest } from '@venzini/contracts';
import { Roles } from '../core/security/roles.decorator';
import { CurrentUser, type SessionUser } from '../core/security/session-user';
import { ZodResponse } from '../core/swagger/zod-response';
import { IdParam } from '../core/validation/id-param';
import { ZodBody } from '../core/validation/zod-body';
import { ApiZodQuery, ZodQuery } from '../core/validation/zod-query';
import type { z } from 'zod';
import { TripService } from './trip.service';

/**
 * Trips (SDD 5.6.3, SEQ-08, SM-03; FR-79, FR-84, BR-29). API-P3: dispatcher and manager read a day's
 * trips (UI-04 Trips tab). API-08: the dispatcher records actual trip times or cancels a planned trip;
 * manager and admin have no write access (FR-04). The admin has no access to either.
 */
@ApiTags('Trips')
@Controller('trips')
export class TripsController {
  constructor(private readonly trips: TripService) {}

  @Roles('API-P3')
  @Get()
  @ApiOperation({
    summary: "API-P3 List a day's trips (dispatcher, manager)",
    description:
      "The trips of the day's current plan once it is decided (each route with at least one approved " +
      'stop), empty before that: route, tanker, driver, estimated and actual times, status and the gap ' +
      'to the estimate in minutes and % (FR-84, the % computed when read). Paged: page 1 and page_size ' +
      '50 by default, page_size up to 200 (SDD 5.6.1); by route ID. 400 ERR-VAL-02 naming the field for ' +
      'a day that is not a real YYYY-MM-DD date or a bad page.',
  })
  @ApiZodQuery(TripsQuery)
  @ZodResponse(200, TripList, "One page of the day's trips")
  async list(@ZodQuery(TripsQuery) query: z.infer<typeof TripsQuery>): Promise<TripList> {
    // Parsed with the contract, so only its fields ever leave the API.
    return TripList.parse(await this.trips.list(query));
  }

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
    @IdParam('routeId') routeId: string,
    @ZodBody(UpdateTripRequest, {
      departure: {
        summary: 'Record the departure',
        value: { actual_departure: '2026-11-01T05:05:00Z' },
      },
      return: {
        summary: 'Record the return (and the departure, if not yet recorded)',
        value: {
          actual_departure: '2026-11-01T05:05:00Z',
          actual_return: '2026-11-01T13:50:00Z',
        },
      },
      cancel: {
        summary: 'Cancel a planned trip',
        value: { cancel: true, reason: 'Tanker breakdown' },
      },
    })
    body: UpdateTripRequest,
  ): Promise<Trip> {
    // Parsed with the contract, so only its fields ever leave the API.
    return Trip.parse(await this.trips.update(routeId, body, actor));
  }
}
