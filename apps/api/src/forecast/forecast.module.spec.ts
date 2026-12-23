import { describe, expect, it } from 'vitest';
import { StatisticalForecastEngine } from './engine/stat/statistical-engine';
import { ForecastModule } from './forecast.module';
import { FORECAST_ENGINE } from './forecast.tokens';

describe('ForecastModule', () => {
  it('binds FORECAST_ENGINE to the statistical engine fc-stat-1.0.0', () => {
    // Read from the module's metadata: building the module needs the database (DataModule).
    const providers = Reflect.getMetadata('providers', ForecastModule) as unknown[];
    expect(providers).toContainEqual({
      provide: FORECAST_ENGINE,
      useClass: StatisticalForecastEngine,
    });
    expect(new StatisticalForecastEngine().modelVersion).toBe('fc-stat-1.0.0');
    expect(Reflect.getMetadata('exports', ForecastModule)).toContain(FORECAST_ENGINE);
  });
});
