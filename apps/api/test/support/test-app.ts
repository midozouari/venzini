import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { PARAMS_PROVIDER_TOKEN } from 'nestjs-pino';
import { Client } from 'pg';
import { AppModule } from '../../src/app.module';
import { setupApp } from '../../src/app.setup';
import { APP_CONFIG } from '../../src/core/config/config.module';
import type { AppConfig } from '../../src/core/config/config.schema';
import { Clock } from '../../src/core/clock/clock';
import { pinoOptions } from '../../src/core/logging/logging.module';
import { TsPlanWorkerStarter } from '../../src/testing/ts-plan-worker-starter';
import { PlanWorkerStarter } from '../../src/routing/plan-worker-starter';
import { ResettableThrottlerStorage } from './resettable-throttler-storage';
import { TestRoutesModule } from './test-routes.module';
import { testDatabaseUrls } from './test-env';

const apiRoot = resolve(__dirname, '../..');

/** A database URL whose connections use the given schema (PostgreSQL search_path). */
function withSchema(url: string, schema: string): string {
  const parsed = new URL(url);
  parsed.searchParams.set('options', `-c search_path=${schema}`);
  // Names every connection after its schema (pg_stat_activity.application_name), so a test can pick out
  // its own app's connections in the shared venzini_test database (P4-T3: the lock waiters).
  parsed.searchParams.set('application_name', schema);
  return parsed.toString();
}

/**
 * Runs the API's migrations into one schema, as the owner role (SDD 8.2: created from migrations).
 *
 * Prisma Migrate takes one advisory lock with a fixed key for every deploy, whatever the schema, so test
 * files starting together used to queue on it and fail after its 10 s timeout (P1002, P6-T0). Each test
 * file deploys into its own new schema, and no migration touches anything shared by the whole database
 * (no roles, default privileges or extensions; only `CREATE SCHEMA IF NOT EXISTS "public"`, a no-op), so
 * these deploys need no lock between them: PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK (Prisma >= 5.3.0) is set
 * here only. The dev database, the seed, Docker and CI deployments keep the lock.
 */
function migrate(ownerUrl: string, schema: string): void {
  const prismaCli = createRequire(resolve(apiRoot, 'package.json')).resolve(
    'prisma/build/index.js',
  );
  const url = new URL(ownerUrl);
  url.searchParams.set('schema', schema);
  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
    cwd: apiRoot,
    env: {
      ...process.env,
      MIGRATE_DATABASE_URL: url.toString(),
      PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK: '1',
    },
    stdio: 'pipe',
  });
}

/**
 * SDD 8.2: each API test file gets its own schema in venzini_test, created from the migrations and
 * dropped at the end, so test files never share state.
 */
export class TestSchema {
  readonly name = `t_${randomBytes(6).toString('hex')}`;
  private readonly urls = testDatabaseUrls();

  /** Connection string of the runtime role, bound to this schema. */
  get appUrl(): string {
    return withSchema(this.urls.app, this.name);
  }

  /** The runtime role's URL for the API's Prisma client, which reads Prisma's `schema` parameter. */
  get apiUrl(): string {
    const url = new URL(this.appUrl);
    url.searchParams.set('schema', this.name);
    return url.toString();
  }

  /** Connection string of the owner role, bound to this schema (tests of the database protection). */
  get ownerUrl(): string {
    return withSchema(this.urls.owner, this.name);
  }

  async create(): Promise<void> {
    await this.asOwner(async (client) => {
      await client.query(`CREATE SCHEMA ${this.name}`);
      await client.query(`GRANT USAGE ON SCHEMA ${this.name} TO venzini_app`);
    });
    migrate(this.urls.owner, this.name);
  }

  /** Runs `prisma migrate deploy` again: applies the migrations not yet recorded (migration tests). */
  deploy(): void {
    migrate(this.urls.owner, this.name);
  }

  async drop(): Promise<void> {
    await this.asOwner((client) => client.query(`DROP SCHEMA IF EXISTS ${this.name} CASCADE`));
  }

  private async asOwner<T>(work: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: this.urls.owner });
    await client.connect();
    try {
      return await work(client);
    } finally {
      await client.end();
    }
  }
}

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
  /** Replaces the default stop rules of the routing search. */
  routing?: AppConfig['routing'];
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
  routing = { seed: 42, maxEvals: 200_000, timeLimitMs: 8_000 },
  configure,
}: TestAppOptions): Promise<NestExpressApplication> {
  const config: AppConfig = {
    nodeEnv,
    port: 0,
    databaseUrl: schema.apiUrl,
    logLevel: 'silent',
    logFileDir: undefined,
    providers: { weather: 'simulated', events: 'simulated', distance: 'simulated' },
    jwtSecret: TEST_JWT_SECRET,
    sessionIdleMin: 30,
    routing,
  };
  const imports = testRoutes ? [AppModule, TestRoutesModule] : [AppModule];
  const builder = Test.createTestingModule({ imports })
    .overrideProvider(APP_CONFIG)
    .useValue(config)
    .overrideProvider(ThrottlerStorage)
    .useValue(new ResettableThrottlerStorage())
    .overrideProvider(PlanWorkerStarter)
    .useValue(new TsPlanWorkerStarter());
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
