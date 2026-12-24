/**
 * Injection token of the ForecastEngine (MOD-FC, SDD 5.9.1): other modules inject the token, never an
 * engine class, so an engine is swapped in ForecastModule alone. Code-only binding in v1; an environment
 * setting comes with the second engine in Phase 9.
 */
export const FORECAST_ENGINE = Symbol('FORECAST_ENGINE');
