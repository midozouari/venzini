import { Module } from '@nestjs/common';
import type { DistanceProvider, EventsProvider, WeatherProvider } from '@venzini/contracts';
import { APP_CONFIG } from '../core/config/config.module';
import type { AppConfig } from '../core/config/config.schema';
import { SimulatedDistanceAdapter } from './adapters/simulated-distance.adapter';
import { SimulatedEventsAdapter } from './adapters/simulated-events.adapter';
import { SimulatedWeatherAdapter } from './adapters/simulated-weather.adapter';
import { DistanceMatrixService } from './distance-matrix.service';
import { ReferenceDataRepository } from './reference-data.repository';
import { ReferenceController } from './reference.controller';

/** Injection tokens of the provider interfaces: `@Inject(WEATHER_PROVIDER) weather: WeatherProvider`. */
export const WEATHER_PROVIDER = Symbol('WEATHER_PROVIDER');
export const EVENTS_PROVIDER = Symbol('EVENTS_PROVIDER');
export const DISTANCE_PROVIDER = Symbol('DISTANCE_PROVIDER');

/**
 * MOD-DATA DataModule (SDD 5.2.2, 5.6.6): owns the network, history, external factor, distance and
 * parameter tables, and binds each provider interface to the adapter named by PROVIDER_WEATHER,
 * PROVIDER_EVENTS and PROVIDER_DIST (NFR-12, NFR-15). A real provider later is one more adapter class
 * and one more case here; other modules only ever inject the tokens. One HTTP endpoint: API-P1 reference
 * lists (ReferenceController, P3-T8).
 */
@Module({
  controllers: [ReferenceController],
  providers: [
    ReferenceDataRepository,
    DistanceMatrixService,
    SimulatedWeatherAdapter,
    SimulatedEventsAdapter,
    SimulatedDistanceAdapter,
    {
      provide: WEATHER_PROVIDER,
      inject: [APP_CONFIG, SimulatedWeatherAdapter],
      useFactory: (config: AppConfig, simulated: SimulatedWeatherAdapter): WeatherProvider => {
        switch (config.providers.weather) {
          case 'simulated':
            return simulated;
        }
      },
    },
    {
      provide: EVENTS_PROVIDER,
      inject: [APP_CONFIG, SimulatedEventsAdapter],
      useFactory: (config: AppConfig, simulated: SimulatedEventsAdapter): EventsProvider => {
        switch (config.providers.events) {
          case 'simulated':
            return simulated;
        }
      },
    },
    {
      provide: DISTANCE_PROVIDER,
      inject: [APP_CONFIG, SimulatedDistanceAdapter],
      useFactory: (config: AppConfig, simulated: SimulatedDistanceAdapter): DistanceProvider => {
        switch (config.providers.distance) {
          case 'simulated':
            return simulated;
        }
      },
    },
  ],
  exports: [
    ReferenceDataRepository,
    DistanceMatrixService,
    WEATHER_PROVIDER,
    EVENTS_PROVIDER,
    DISTANCE_PROVIDER,
  ],
})
export class DataModule {}
