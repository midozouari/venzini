import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_CONFIG } from '../core/config/config.module';
import type { AppConfig } from '../core/config/config.schema';
import { ChoosingForecastEngine } from './engine/auto/choosing-engine';
import type { ForecastEngine } from './engine/forecast-engine';
import { StatisticalForecastEngine } from './engine/stat/statistical-engine';
import { ForecastModule } from './forecast.module';
import { FORECAST_ENGINE } from './forecast.tokens';
import { loadModel } from './model/load-model';

interface Binding {
  provide: unknown;
  inject: unknown[];
  useFactory: (config: Pick<AppConfig, 'forecastEngine'>) => ForecastEngine;
}

describe('ForecastModule', () => {
  // Read from the module's metadata: building the module needs the database (DataModule).
  const providers = Reflect.getMetadata('providers', ForecastModule) as Binding[];
  const binding = providers.find((p) => p.provide === FORECAST_ENGINE)!;

  it('binds FORECAST_ENGINE by the setting: auto = fc-auto-1.0.0, formula = fc-stat-1.0.0 (P9-T5)', () => {
    expect(binding.inject).toEqual([APP_CONFIG]);
    const auto = binding.useFactory({ forecastEngine: 'auto' });
    expect(auto).toBeInstanceOf(ChoosingForecastEngine);
    expect([auto.modelVersion, ...auto.resultVersions]).toEqual([
      'fc-auto-1.0.0',
      'fc-stat-1.0.0',
      'fc-ml-1.0.0',
    ]);
    const formula = binding.useFactory({ forecastEngine: 'formula' });
    expect(formula).toBeInstanceOf(StatisticalForecastEngine);
    expect([formula.modelVersion, ...formula.resultVersions]).toEqual([
      'fc-stat-1.0.0',
      'fc-stat-1.0.0',
    ]);
    expect(Reflect.getMetadata('exports', ForecastModule)).toContain(FORECAST_ENGINE);
  });

  it('a missing or damaged model file is a clear error that names the way back', () => {
    const folder = mkdtempSync(join(tmpdir(), 'venzini-model-'));
    try {
      const file = join(folder, 'model.json');
      expect(() => loadModel(file)).toThrow(/model\.json is missing.*FORECAST_ENGINE=formula/);
      writeFileSync(file, '{"version":"fc-ml-1.0.0"}');
      expect(() => loadModel(file)).toThrow(/model\.json is damaged.*copy:model/);
    } finally {
      rmSync(folder, { recursive: true });
    }
  });
});
