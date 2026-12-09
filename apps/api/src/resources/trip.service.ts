import { Injectable } from '@nestjs/common';
import type { Trip, TripList, TripsQuery, UpdateTripRequest } from '@venzini/contracts';
import { Clock } from '../core/clock/clock';
import { VenziniError } from '../core/errors/venzini-error';
import type { SessionUser } from '../core/security/session-user';
import { TripRepository } from './trip.repository';
import { checkApproved, nextTrip, toTrip } from './trip.rules';

/**
 * TripService (MOD-RES, SDD 5.4, 5.6.3, SEQ-08, SM-03): the dispatcher records a trip's actual departure
 * and return, or cancels it before departure (FR-79, BR-29); the gap to the estimate is stored with the
 * return (FR-84). "Now" comes from the Clock, so tests run on a fixed time.
 * P4-T4: API-08; P4-T5: API-P3, the day's trips with the gap in % computed when read (TBL-19 stores
 * only minutes).
 */
@Injectable()
export class TripService {
  constructor(
    private readonly trips: TripRepository,
    private readonly clock: Clock,
  ) {}

  /**
   * API-08 (the body's shape is already checked by the controller): in one transaction, the trip row is
   * locked; unknown → 404 ERR-API-01; not the day's current decided plan or no approved stop → 409
   * ERR-VAL-04 (the trips API-P3 lists); then SM-03 and the time rules (`nextTrip`); the trip columns
   * are written with the dispatcher and the time.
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

  /**
   * API-P3 (the day and the page are already checked by the controller): one page of the trips of the
   * day's decided current plan, empty before the decision (`TripRepository.listForDay`).
   */
  async list(query: TripsQuery): Promise<TripList> {
    const { items, total } = await this.trips.listForDay(query.day, query.page, query.page_size);
    return { items: items.map(toTrip), page: query.page, page_size: query.page_size, total };
  }
}
