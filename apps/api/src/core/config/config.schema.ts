import { ProviderSource } from '@venzini/contracts';
import { z } from 'zod';

/** An empty value (`PORT=`) counts as unset, so the default applies. */
const blankToUndefined = (value: unknown): unknown => (value === '' ? undefined : value);

/** The public placeholder JWT_SECRET in .env.example: anyone can read it, so the API refuses it. */
export const EXAMPLE_JWT_SECRET = 'change-me-jwt-secret-at-least-32-characters';

/** PROVIDER_*: the adapter bound to one provider interface; only `simulated` exists in v1. */
const providerSetting = () =>
  z.preprocess(
    blankToUndefined,
    z
      .enum(ProviderSource.options, {
        error: `must be one of ${ProviderSource.options.join(', ')}`,
      })
      .default('simulated'),
  );

/** A whole number between two limits, with a default. */
const wholeNumber = (min: number, max: number, byDefault: number) => {
  const error = `must be a whole number between ${min} and ${max}`;
  return z.preprocess(
    blankToUndefined,
    z.coerce
      .number({ error })
      .int({ error })
      .min(min, { error })
      .max(max, { error })
      .default(byDefault),
  );
};

/**
 * Every environment variable the API reads (SDD 5.11.2, 6.4), validated once at start.
 * Later tasks add one field each here and in `toAppConfig` (DATABASE_URL in P1-T3, LOG_LEVEL in P1-T4, JWT_SECRET and SESSION_IDLE_MIN in P3-T3).
 * Messages name the rule only, never the value, so a secret can never be printed.
 */
export const envSchema = z.object({
  NODE_ENV: z.preprocess(
    blankToUndefined,
    z
      .enum(['development', 'production', 'test'], {
        error: 'must be one of development, production, test',
      })
      .default('development'),
  ),
  // SDD 5.11.1: the API listens on container port 3000.
  PORT: z.preprocess(
    blankToUndefined,
    z.coerce
      .number({ error: 'must be a whole number between 1 and 65535' })
      .int({ error: 'must be a whole number between 1 and 65535' })
      .min(1, { error: 'must be a whole number between 1 and 65535' })
      .max(65535, { error: 'must be a whole number between 1 and 65535' })
      .default(3000),
  ),
  // P8-T3: how many proxies stand in front, so whose X-Forwarded-For is believed. 0 (default): the API is
  // reached directly and the header is ignored. 1: behind nginx (docker-compose.yml), which overwrites it.
  TRUSTED_PROXIES: wholeNumber(0, 1, 0),
  // SDD 5.11.2: runtime connection as venzini_app. Required; it holds a password, so it is never printed.
  // MIGRATE_DATABASE_URL (venzini_owner) is read only by the Prisma CLI, never by the API.
  DATABASE_URL: z.preprocess(
    blankToUndefined,
    z
      .string({ error: 'is missing' })
      .regex(/^postgres(ql)?:\/\/\S+$/, { error: 'must be a postgresql:// connection URL' }),
  ),
  // SDD 5.11.2: pino log level.
  LOG_LEVEL: z.preprocess(
    blankToUndefined,
    z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'], {
        error: 'must be one of fatal, error, warn, info, debug, trace, silent',
      })
      .default('info'),
  ),
  // Folder for rotated log files (the api-logs volume in Docker, SDD 6.3). Unset: stdout only.
  // Not in SDD 5.11.2; added in P1-T6.
  LOG_FILE_DIR: z.preprocess(
    blankToUndefined,
    z
      .string()
      .regex(/^(\/|[A-Za-z]:[\\/])/, { error: 'must be an absolute folder path' })
      .optional(),
  ),
  // SDD 5.6.6, 5.11.2: adapter bound to each provider interface (NFR-12, NFR-15). v1 has only the
  // simulated adapters; a real one adds a value here and a case in DataModule.
  PROVIDER_WEATHER: providerSetting(),
  PROVIDER_EVENTS: providerSetting(),
  PROVIDER_DIST: providerSetting(),
  // SDD 5.11.2, 6.1.2: signs the session JWT (HS256). Required, at least 32 characters and never the
  // public .env.example value (SEC-P3-01); a secret, so it is never printed or logged.
  JWT_SECRET: z.preprocess(
    blankToUndefined,
    z
      .string({ error: 'is missing' })
      .min(32, { error: 'must be at least 32 characters' })
      .refine((value) => value !== EXAMPLE_JWT_SECRET, {
        error:
          'is still the example value from .env.example; replace it with your own secret (see README)',
      }),
  ),
  // SDD 5.11.2, NFR-22: minutes of inactivity after which a session ends.
  SESSION_IDLE_MIN: z.preprocess(
    blankToUndefined,
    z.coerce
      .number({ error: 'must be a whole number between 1 and 120' })
      .int({ error: 'must be a whole number between 1 and 120' })
      .min(1, { error: 'must be a whole number between 1 and 120' })
      .max(120, { error: 'must be a whole number between 1 and 120' })
      .default(30),
  ),
  // P9-T5: auto = for each tank the formula or the trained model, whichever was better on its own past;
  // formula = the way back to the formula alone.
  FORECAST_ENGINE: z.preprocess(
    blankToUndefined,
    z.enum(['auto', 'formula'], { error: 'must be one of auto, formula' }).default('auto'),
  ),
  // SDD 5.11.2, 5.9.4: the seed and the two stop rules of the routing search (NFR-13, NFR-19). At most
  // 25 s, so that with the 5 s the worker may still take the answer comes within the 30 s of NFR-24.
  ROUTING_SEED: wholeNumber(0, 2_147_483_647, 42),
  ROUTING_MAX_EVALS: wholeNumber(1_000, 10_000_000, 200_000),
  ROUTING_TIME_LIMIT_MS: wholeNumber(100, 25_000, 8_000),
});

export type Env = z.infer<typeof envSchema>;

/** The typed settings other modules inject (token `APP_CONFIG`). */
export interface AppConfig {
  readonly nodeEnv: Env['NODE_ENV'];
  readonly port: number;
  /** 0 or 1: the address of a request is the direct peer, or the one nginx gives. */
  readonly trustedProxies: number;
  readonly databaseUrl: string;
  readonly logLevel: Env['LOG_LEVEL'];
  readonly logFileDir: string | undefined;
  /** Adapter bound to IF-WEATHER, IF-EVENTS and IF-DIST (SDD 5.6.6). */
  readonly providers: Readonly<{
    weather: ProviderSource;
    events: ProviderSource;
    distance: ProviderSource;
  }>;
  /** HS256 key of the session JWT (SDD 6.1.2). Never logged. */
  readonly jwtSecret: string;
  /** Idle limit of a session in minutes (NFR-22). */
  readonly sessionIdleMin: number;
  /** The engine bound to FORECAST_ENGINE (P9-T5). */
  readonly forecastEngine: Env['FORECAST_ENGINE'];
  /** ALG-04: seed, evaluation budget and time limit of the routing search (NFR-13, NFR-19). */
  readonly routing: Readonly<{ seed: number; maxEvals: number; timeLimitMs: number }>;
}

export function toAppConfig(env: Env): AppConfig {
  return Object.freeze({
    nodeEnv: env.NODE_ENV,
    port: env.PORT,
    trustedProxies: env.TRUSTED_PROXIES,
    databaseUrl: env.DATABASE_URL,
    logLevel: env.LOG_LEVEL,
    logFileDir: env.LOG_FILE_DIR,
    providers: Object.freeze({
      weather: env.PROVIDER_WEATHER,
      events: env.PROVIDER_EVENTS,
      distance: env.PROVIDER_DIST,
    }),
    jwtSecret: env.JWT_SECRET,
    sessionIdleMin: env.SESSION_IDLE_MIN,
    forecastEngine: env.FORECAST_ENGINE,
    routing: Object.freeze({
      seed: env.ROUTING_SEED,
      maxEvals: env.ROUTING_MAX_EVALS,
      timeLimitMs: env.ROUTING_TIME_LIMIT_MS,
    }),
  });
}
