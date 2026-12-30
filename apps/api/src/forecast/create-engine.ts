import type { AppConfig } from '../core/config/config.schema';
import { ChoosingForecastEngine } from './engine/auto/choosing-engine';
import type { ForecastEngine } from './engine/forecast-engine';
import { StatisticalForecastEngine } from './engine/stat/statistical-engine';
import { loadModel } from './model/load-model';

/**
 * The engine of the FORECAST_ENGINE setting (P9-T5): `auto` chooses between the formula and the trained
 * model for each tank; `formula` is the way back to fc-stat-1.0.0 alone and does not read the model file.
 */
export function createForecastEngine(setting: AppConfig['forecastEngine']): ForecastEngine {
  switch (setting) {
    case 'auto':
      return new ChoosingForecastEngine(loadModel());
    case 'formula':
      return new StatisticalForecastEngine();
  }
}
