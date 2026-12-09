import { Module } from '@nestjs/common';
import { DataModule } from '../data/data.module';
import { ResourceRepository } from './resource.repository';
import { ResourceService } from './resource.service';
import { ResourcesController } from './resources.controller';

/**
 * MOD-RES ResourcesModule (SDD 5.2, Appendix B): the day's resources (TBL-11 to TBL-14, API-06, API-07)
 * and the trip columns of route (API-08, API-P3). Master data (tankers, drivers) is read through DATA;
 * routes are read with a plain query, so RoutingModule never becomes a dependency (SDD 5.4).
 * Phase 4: P4-T1 API-06 read; P4-T2 API-07 save.
 */
@Module({
  imports: [DataModule],
  controllers: [ResourcesController],
  providers: [ResourceRepository, ResourceService],
})
export class ResourcesModule {}
