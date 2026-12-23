import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import type { ForecastEngine } from './engine/forecast-engine';
import { StatisticalForecastEngine } from './engine/stat/statistical-engine';
import { ForecastModule } from './forecast.module';
import { FORECAST_ENGINE } from './forecast.tokens';

describe('ForecastModule', () => {
  it('binds FORECAST_ENGINE to the statistical engine fc-stat-1.0.0', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [ForecastModule] }).compile();
    const engine = moduleRef.get<ForecastEngine>(FORECAST_ENGINE);
    expect(engine).toBeInstanceOf(StatisticalForecastEngine);
    expect(engine.modelVersion).toBe('fc-stat-1.0.0');
  });
});
