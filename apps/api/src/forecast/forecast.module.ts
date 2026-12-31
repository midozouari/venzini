import { Module } from '@nestjs/common';
import { APP_CONFIG } from '../core/config/config.module';
import type { AppConfig } from '../core/config/config.schema';
import { DataModule } from '../data/data.module';
import { createForecastEngine } from './create-engine';
import type { ForecastEngine } from './engine/forecast-engine';
import { ForecastController } from './forecast.controller';
import { ForecastRepository } from './forecast.repository';
import { ForecastService } from './forecast.service';
import { FORECAST_ENGINE } from './forecast.tokens';

/**
 * MOD-FC (SDD 5.9.1). Binds the engine of the FORECAST_ENGINE setting to the token FORECAST_ENGINE
 * (create-engine.ts), so other modules inject the token and an engine is swapped here alone. P5-T4: API-10
 * forecast and API-19 totals (ForecastController), the stored forecasts (TBL-17) and the factor sentences.
 */
@Module({
  imports: [DataModule],
  controllers: [ForecastController],
  providers: [
    {
      provide: FORECAST_ENGINE,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): ForecastEngine =>
        createForecastEngine(config.forecastEngine),
    },
    ForecastRepository,
    ForecastService,
  ],
  exports: [FORECAST_ENGINE, ForecastService],
})
export class ForecastModule {}
