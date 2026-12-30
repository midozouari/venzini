/**
 * Injection token of the ForecastEngine (MOD-FC, SDD 5.9.1): other modules inject the token, never an
 * engine class, so an engine is swapped in ForecastModule alone. The environment setting of the same name
 * chooses it (P9-T5).
 */
export const FORECAST_ENGINE = Symbol('FORECAST_ENGINE');
