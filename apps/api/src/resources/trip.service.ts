import { Injectable } from '@nestjs/common';
import type { Trip, UpdateTripRequest } from '@venzini/contracts';
import { Clock } from '../core/clock/clock';
import { VenziniError } from '../core/errors/venzini-error';
import type { SessionUser } from '../core/security/session-user';
import { TripRepository } from './trip.repository';
import { checkApproved, nextTrip, toTrip } from './trip.rules';

/**
 * TripService (MOD-RES, SDD 5.4, 5.6.3, SEQ-08, SM-03): the dispatcher records a trip's actual departure
 * and return, or cancels it before departure (FR-79, BR-29); the gap to the estimate is stored with the
 * return (FR-84). "Now" comes from the Clock, so tests run on a fixed time.
 * P4-T4: API-08.
 */
@Injectable()
export class TripService {
  constructor(
    private readonly trips: TripRepository,
    private readonly clock: Clock,
  ) {}

  /**
   * API-08 (the body's shape is already checked by the controller): in one transaction, the trip row is
   * locked; unknown → 404 ERR-API-01; not a decided plan or no approved stop → 409 ERR-VAL-04; then SM-03
   * and the time rules (`nextTrip`); the trip columns are written with the dispatcher and the time.
   * It never takes the per-day lock (SDD 5.10.3): a decided day keeps recording its trips.
   */
  async update(routeId: string, body: UpdateTripRequest, actor: SessionUser): Promise<Trip> {
    return this.trips.transaction(async (tx) => {
      const trip = await this.trips.lockTrip(tx, routeId);
      if (!trip) throw new VenziniError('ERR-API-01');
      checkApproved(trip);
      const now = this.clock.now();
      const change = nextTrip(trip, body, now);
      await this.trips.updateTrip(tx, routeId, {
        ...change,
        trip_updated_by: actor.id,
        trip_updated_at: now,
      });
      return toTrip({ ...trip, ...change });
    });
  }
}
