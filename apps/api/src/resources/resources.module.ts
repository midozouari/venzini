import { Module } from '@nestjs/common';
import { DataModule } from '../data/data.module';
import { ResourceRepository } from './resource.repository';
import { ResourceService } from './resource.service';
import { ResourcesController } from './resources.controller';
import { TripRepository } from './trip.repository';
import { TripService } from './trip.service';
import { TripsController } from './trips.controller';

/**
 * MOD-RES ResourcesModule (SDD 5.2, Appendix B): the day's resources (TBL-11 to TBL-14, API-06, API-07)
 * and the trip columns of route (API-08, API-P3). Master data (tankers, drivers) is read through DATA;
 * routes are read with a plain query, so RoutingModule never becomes a dependency (SDD 5.4).
 * Phase 4: P4-T1 API-06 read; P4-T2 API-07 save; P4-T3 the day lock; P4-T4 API-08 trip times;
 * P4-T5 API-P3 the day's trips.
 */
@Module({
  imports: [DataModule],
  controllers: [ResourcesController, TripsController],
  providers: [ResourceRepository, ResourceService, TripRepository, TripService],
  // P5-T6: RiskModule reads the day's latest version for the API-09 KPIs (ResourceService.latestVersion).
  exports: [ResourceService],
})
export class ResourcesModule {}
