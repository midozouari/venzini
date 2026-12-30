import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { PARAMS_PROVIDER_TOKEN } from 'nestjs-pino';
import { AppModule } from '../../src/app.module';
import { setupApp } from '../../src/app.setup';
import { APP_CONFIG } from '../../src/core/config/config.module';
import type { AppConfig } from '../../src/core/config/config.schema';
import { Clock } from '../../src/core/clock/clock';
import { PURGE_TIMES, type PurgeTimes } from '../../src/core/purge/purge.service';
import { pinoOptions } from '../../src/core/logging/logging.module';
import { TsPlanWorkerStarter } from '../../src/testing/ts-plan-worker-starter';
import { PlanWorkerStarter } from '../../src/routing/plan-worker-starter';
import { ResettableThrottlerStorage } from './resettable-throttler-storage';
import { TestRoutesModule } from './test-routes.module';
import type { TestSchema } from './test-schema';

export { TestSchema } from './test-schema';

export interface TestAppOptions {
  schema: TestSchema;
  nodeEnv?: AppConfig['nodeEnv'];
  /** Replaces the system clock (for example a FixedClock), for tests of time windows. */
  clock?: Clock;
  /**
   * When given, every log line (level trace and up, with the API's real redaction) is pushed here
   * instead of being dropped, for gray-box checks of what the logs contain.
   */
  logLines?: string[];
  /**
   * false builds the real app from AppModule alone, without the test-only routes (default true), to prove
   * they never exist in production.
   */
  testRoutes?: boolean;
  /** 1: the app behaves as behind nginx (default 0, reached directly). */
  trustedProxies?: number;
  /** The FORECAST_ENGINE setting; `auto` as in production. */
  forecastEngine?: AppConfig['forecastEngine'];
  /** Replaces the default stop rules of the routing search. */
  routing?: AppConfig['routing'];
  /**
   * When the daily purge runs (default: never while the tests run). It follows the real date, and many tests work on
   * a fixed one, so it would delete their sessions.
   */
  purge?: PurgeTimes;
  /** Replaces more providers (for example the PlanSolver) before the app is built. */
  configure?: (builder: TestingModuleBuilder) => void;
}

/** The JWT secret of the API tests only (32 characters, the minimum). */
export const TEST_JWT_SECRET = 'test-only-jwt-secret-32-chars-xx';

/** Empties the rate-limit counts, so a test starts with none (see ResettableThrottlerStorage). */
export function resetRateLimits(app: NestExpressApplication): void {
  app.get<ResettableThrottlerStorage>(ThrottlerStorage).reset();
}

/** The app's routing workers, as started by the tests. */
export const workersOf = (app: NestExpressApplication) =>
  app.get<TsPlanWorkerStarter>(PlanWorkerStarter);

/** The engine of the default configuration, unless a test asks for the formula alone. */
const engineOf = (asked: TestAppOptions['forecastEngine']) => asked ?? 'auto';

/**
 * The real API (AppModule, set up by the same setupApp as main.ts) plus the test-only routes, with a
 * test configuration: the test schema, silent logs, no log files.
 */
export async function createTestApp({
  schema,
  nodeEnv = 'development',
  clock,
  logLines,
  testRoutes = true,
  trustedProxies = 0,
  forecastEngine,
  routing = { seed: 42, maxEvals: 200_000, timeLimitMs: 8_000 },
  purge = { first: 2_000_000_000, next: 2_000_000_000 },
  configure,
}: TestAppOptions): Promise<NestExpressApplication> {
  const config: AppConfig = {
    nodeEnv,
    port: 0,
    trustedProxies,
    databaseUrl: schema.apiUrl,
    logLevel: 'silent',
    logFileDir: undefined,
    providers: { weather: 'simulated', events: 'simulated', distance: 'simulated' },
    jwtSecret: TEST_JWT_SECRET,
    sessionIdleMin: 30,
    forecastEngine: engineOf(forecastEngine),
    routing,
  };
  const imports = testRoutes ? [AppModule, TestRoutesModule] : [AppModule];
  const builder = Test.createTestingModule({ imports })
    .overrideProvider(APP_CONFIG)
    .useValue(config)
    .overrideProvider(ThrottlerStorage)
    .useValue(new ResettableThrottlerStorage())
    .overrideProvider(PlanWorkerStarter)
    .useValue(new TsPlanWorkerStarter())
    .overrideProvider(PURGE_TIMES)
    .useValue(purge);
  if (clock) builder.overrideProvider(Clock).useValue(clock);
  if (logLines) {
    const options = pinoOptions({ ...config, logLevel: 'trace' });
    const capture = { write: (line: string) => void logLines.push(line) };
    builder.overrideProvider(PARAMS_PROVIDER_TOKEN).useValue({ pinoHttp: [options, capture] });
  }
  configure?.(builder);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ bufferLogs: true });
  await setupApp(app, config);
  return app;
}
