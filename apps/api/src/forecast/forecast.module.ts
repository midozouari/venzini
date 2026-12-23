import { Module } from '@nestjs/common';
import { StatisticalForecastEngine } from './engine/stat/statistical-engine';
import { FORECAST_ENGINE } from './forecast.tokens';

/**
 * MOD-FC (SDD 5.9.1). Binds the Phase 5 statistical engine (fc-stat-1.0.0) to FORECAST_ENGINE, so other
 * modules inject the token and an engine is swapped here alone. The endpoints, the factor sentences and
 * the stored forecasts come in P5-T4.
 */
@Module({
  providers: [{ provide: FORECAST_ENGINE, useClass: StatisticalForecastEngine }],
  exports: [FORECAST_ENGINE],
})
export class ForecastModule {}
