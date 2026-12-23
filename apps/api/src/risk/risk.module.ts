import { Module } from '@nestjs/common';
import { DataModule } from '../data/data.module';
import { ForecastModule } from '../forecast/forecast.module';
import { ResourcesModule } from '../resources/resources.module';
import { Alg03RiskScorer } from './engine/alg03-risk-scorer';
import { NetworkController } from './network.controller';
import { PlanStatusRepository } from './plan-status.repository';
import { RiskService } from './risk.service';
import { RISK_SCORER } from './risk.tokens';

/**
 * MOD-RISK (SDD 5.9.3). Binds the Phase 5 ALG-03 scorer to RISK_SCORER, so other modules inject the token
 * and a scorer is swapped here alone. P5-T6: API-09 network overview (NetworkController, RiskService).
 *
 * Dependencies (SDD 5.4 allows Forecast, Explanation, Data, Core): Forecast for the forecasts and Data for
 * the stations. The API-09 KPIs also need the day's resources and plan status:
 * - Resources, through ResourceService.latestVersion only. A new edge, without a cycle: Resources depends
 *   on Data and Core alone.
 * - The plan status, with a plain read-only query of the day's current plan (PlanStatusRepository).
 *   RoutingModule depends on Risk, so Risk never imports Routing.
 * docs/sdd-deviations.md, P5-T6.
 */
@Module({
  imports: [DataModule, ForecastModule, ResourcesModule],
  controllers: [NetworkController],
  providers: [
    { provide: RISK_SCORER, useClass: Alg03RiskScorer },
    PlanStatusRepository,
    RiskService,
  ],
  exports: [RISK_SCORER],
})
export class RiskModule {}
