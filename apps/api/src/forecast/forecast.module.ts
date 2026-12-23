import { Module } from '@nestjs/common';
import { DataModule } from '../data/data.module';
import { StatisticalForecastEngine } from './engine/stat/statistical-engine';
import { ForecastController } from './forecast.controller';
import { ForecastRepository } from './forecast.repository';
import { ForecastService } from './forecast.service';
import { FORECAST_ENGINE } from './forecast.tokens';

/**
 * MOD-FC (SDD 5.9.1). Binds the Phase 5 statistical engine (fc-stat-1.0.0) to FORECAST_ENGINE, so other
 * modules inject the token and an engine is swapped here alone. P5-T4: API-10 forecast and API-19 totals
 * (ForecastController), the stored forecasts (TBL-17) and the factor sentences.
 */
@Module({
  imports: [DataModule],
  controllers: [ForecastController],
  providers: [
    { provide: FORECAST_ENGINE, useClass: StatisticalForecastEngine },
    ForecastRepository,
    ForecastService,
  ],
  exports: [FORECAST_ENGINE, ForecastService],
})
export class ForecastModule {}
