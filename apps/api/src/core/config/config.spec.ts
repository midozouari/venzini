import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigError, parseConfig } from './config';
import { EXAMPLE_JWT_SECRET } from './config.schema';

const DATABASE_URL = 'postgresql://venzini_app:app-secret-123@localhost:5433/venzini';
/** A test-only secret of exactly 32 characters (the minimum). */
const JWT_SECRET = 'test-only-jwt-secret-32-chars-xx';
/** The required variables with valid values. */
const REQUIRED = { DATABASE_URL, JWT_SECRET };

/** Runs parseConfig and returns the ConfigError it throws (fails the test if it does not throw). */
function configError(env: NodeJS.ProcessEnv): ConfigError {
  try {
    parseConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  throw new Error('parseConfig did not throw');
}

describe('parseConfig (SDD 6.4)', () => {
  it('accepts valid values and returns a frozen, typed config', () => {
    const config = parseConfig({
      NODE_ENV: 'production',
      PORT: '8081',
      ...REQUIRED,
      LOG_LEVEL: 'debug',
      LOG_FILE_DIR: '/app/logs',
    });
    expect(config).toEqual({
      nodeEnv: 'production',
      port: 8081,
      trustedProxies: 0,
      databaseUrl: DATABASE_URL,
      logLevel: 'debug',
      logFileDir: '/app/logs',
      providers: { weather: 'simulated', events: 'simulated', distance: 'simulated' },
      jwtSecret: JWT_SECRET,
      sessionIdleMin: 30,
      forecastEngine: 'auto',
      routing: { seed: 42, maxEvals: 200_000, timeLimitMs: 8_000 },
    });
    expect(Object.isFrozen(config)).toBe(true);
  });

  it('applies the defaults when optional values are unset', () => {
    expect(parseConfig({ ...REQUIRED })).toEqual({
      nodeEnv: 'development',
      port: 3000,
      trustedProxies: 0,
      databaseUrl: DATABASE_URL,
      logLevel: 'info',
      logFileDir: undefined,
      providers: { weather: 'simulated', events: 'simulated', distance: 'simulated' },
      jwtSecret: JWT_SECRET,
      sessionIdleMin: 30,
      forecastEngine: 'auto',
      routing: { seed: 42, maxEvals: 200_000, timeLimitMs: 8_000 },
    });
  });

  it.each([
    ['ROUTING_SEED', '0', '2147483647', ['-1', '2147483648', '1.5', 'abc']],
    ['ROUTING_MAX_EVALS', '1000', '10000000', ['999', '10000001', '1000.5', 'many']],
    ['ROUTING_TIME_LIMIT_MS', '100', '25000', ['99', '25001', '100.5', '8s']],
  ])('%s: a whole number between %s and %s (P6-T6)', (name, min, max, refused) => {
    for (const value of [min, max])
      expect(() => parseConfig({ ...REQUIRED, [name]: value })).not.toThrow();
    for (const value of refused) {
      const { message } = configError({ ...REQUIRED, [name]: value });
      expect(message).toContain(name);
      expect(message).toContain(`must be a whole number between ${min} and ${max}`);
    }
  });

  it('FORECAST_ENGINE is auto or formula, and auto by default (P9-T5)', () => {
    expect(parseConfig({ ...REQUIRED, FORECAST_ENGINE: 'formula' }).forecastEngine).toBe('formula');
    expect(parseConfig({ ...REQUIRED, FORECAST_ENGINE: '' }).forecastEngine).toBe('auto');
    expect(configError({ ...REQUIRED, FORECAST_ENGINE: 'model' }).problems).toEqual([
      'FORECAST_ENGINE: must be one of auto, formula',
    ]);
  });

  it('treats an empty value as unset (PORT= keeps the default)', () => {
    expect(parseConfig({ ...REQUIRED, PORT: '', NODE_ENV: '', LOG_LEVEL: '' })).toMatchObject({
      port: 3000,
      nodeEnv: 'development',
      logLevel: 'info',
    });
  });

  it('accepts a postgres:// URL and a Windows log folder', () => {
    const config = parseConfig({
      JWT_SECRET,
      DATABASE_URL: 'postgres://u:p@h:5432/db',
      LOG_FILE_DIR: 'C:\\logs',
    });
    expect(config.databaseUrl).toBe('postgres://u:p@h:5432/db');
    expect(config.logFileDir).toBe('C:\\logs');
  });

  it.each(['abc', '0', '70000', '3.5', '-1'])('rejects PORT=%s', (port) => {
    expect(configError({ ...REQUIRED, PORT: port }).problems).toEqual([
      'PORT: must be a whole number between 1 and 65535',
    ]);
  });

  it('rejects an unknown NODE_ENV', () => {
    expect(configError({ ...REQUIRED, NODE_ENV: 'staging' }).problems).toEqual([
      'NODE_ENV: must be one of development, production, test',
    ]);
  });

  it('rejects an unknown LOG_LEVEL and a relative LOG_FILE_DIR', () => {
    expect(configError({ ...REQUIRED, LOG_LEVEL: 'loud', LOG_FILE_DIR: 'logs' }).problems).toEqual([
      'LOG_LEVEL: must be one of fatal, error, warn, info, debug, trace, silent',
      'LOG_FILE_DIR: must be an absolute folder path',
    ]);
  });

  it('accepts only the simulated provider adapters in v1 (SDD 5.6.6, NFR-15)', () => {
    expect(
      configError({ ...REQUIRED, PROVIDER_WEATHER: 'openweather', PROVIDER_DIST: 'osrm' }).problems,
    ).toEqual([
      'PROVIDER_WEATHER: must be one of simulated',
      'PROVIDER_DIST: must be one of simulated',
    ]);
    expect(parseConfig({ ...REQUIRED, PROVIDER_EVENTS: 'simulated' }).providers.events).toBe(
      'simulated',
    );
  });

  it.each([
    ['unset', undefined],
    ['empty', ''],
  ])('reports DATABASE_URL as missing when %s', (_, value) => {
    expect(configError({ JWT_SECRET, DATABASE_URL: value }).problems).toEqual([
      'DATABASE_URL: is missing',
    ]);
  });

  it('rejects a DATABASE_URL that is not a postgresql:// URL', () => {
    expect(configError({ JWT_SECRET, DATABASE_URL: 'mysql://u:p@h/db' }).problems).toEqual([
      'DATABASE_URL: must be a postgresql:// connection URL',
    ]);
  });

  it('lists every invalid variable at once', () => {
    const error = configError({ NODE_ENV: 'staging', PORT: '99999', JWT_SECRET });
    expect(error.problems).toEqual([
      'NODE_ENV: must be one of development, production, test',
      'PORT: must be a whole number between 1 and 65535',
      'DATABASE_URL: is missing',
    ]);
    expect(error.message).toBe(
      'Invalid configuration:\n' +
        '  - NODE_ENV: must be one of development, production, test\n' +
        '  - PORT: must be a whole number between 1 and 65535\n' +
        '  - DATABASE_URL: is missing',
    );
  });

  it('never puts a value, and so never a secret, in the messages', () => {
    const secrets = [
      'topsecret-pw',
      'staging-secret',
      'port-secret',
      'loud-secret',
      'dir-secret',
      'short-jwt-secret',
    ];
    const error = configError({
      JWT_SECRET: 'short-jwt-secret',
      DATABASE_URL: 'mysql://venzini_app:topsecret-pw@db/venzini',
      NODE_ENV: 'staging-secret',
      PORT: 'port-secret',
      LOG_LEVEL: 'loud-secret',
      LOG_FILE_DIR: 'dir-secret',
    });
    expect(error.problems).toHaveLength(6);
    for (const secret of secrets) expect(error.message).not.toContain(secret);
  });

  describe('JWT_SECRET (SDD 6.1.2), boundary values', () => {
    it.each([
      ['unset', undefined],
      ['empty', ''],
    ])('reports JWT_SECRET as missing when %s', (_, value) => {
      expect(configError({ DATABASE_URL, JWT_SECRET: value }).problems).toEqual([
        'JWT_SECRET: is missing',
      ]);
    });

    it('rejects 31 characters', () => {
      expect(configError({ DATABASE_URL, JWT_SECRET: 'x'.repeat(31) }).problems).toEqual([
        'JWT_SECRET: must be at least 32 characters',
      ]);
    });

    it('refuses the .env.example placeholder (SEC-P3-01), without printing it', () => {
      const error = configError({ DATABASE_URL, JWT_SECRET: EXAMPLE_JWT_SECRET });
      expect(error.problems).toEqual([
        'JWT_SECRET: is still the example value from .env.example; replace it with your own secret (see README)',
      ]);
      expect(error.message).not.toContain(EXAMPLE_JWT_SECRET);
    });

    it('keeps the placeholder in sync with the JWT_SECRET line of .env.example', () => {
      const example = readFileSync(resolve(__dirname, '../../../../../.env.example'), 'utf8');
      expect(/^JWT_SECRET=(.*)$/m.exec(example)?.[1]?.trim()).toBe(EXAMPLE_JWT_SECRET);
    });

    it('accepts 32 characters', () => {
      expect(parseConfig({ DATABASE_URL, JWT_SECRET: 'x'.repeat(32) }).jwtSecret).toBe(
        'x'.repeat(32),
      );
    });
  });

  describe('SESSION_IDLE_MIN (NFR-22), boundary values', () => {
    it.each([
      ['1', 1],
      ['120', 120],
      ['', 30],
    ])('accepts SESSION_IDLE_MIN=%s', (value, expected) => {
      expect(parseConfig({ ...REQUIRED, SESSION_IDLE_MIN: value }).sessionIdleMin).toBe(expected);
    });

    it.each(['0', '121', '2.5', 'abc'])('rejects SESSION_IDLE_MIN=%s', (value) => {
      expect(configError({ ...REQUIRED, SESSION_IDLE_MIN: value }).problems).toEqual([
        'SESSION_IDLE_MIN: must be a whole number between 1 and 120',
      ]);
    });
  });

  it.each(['-1', '2', 'true'])('refuses TRUSTED_PROXIES=%s: one proxy at most', (value) => {
    expect(configError({ ...REQUIRED, TRUSTED_PROXIES: value }).problems).toEqual([
      'TRUSTED_PROXIES: must be a whole number between 0 and 1',
    ]);
  });
});

describe('getConfig: the settings the API starts with (QA-P3-01)', () => {
  const loadEnvFile = vi.spyOn(process, 'loadEnvFile');

  /** A new copy of the module: nothing is remembered from another test. */
  const fresh = async () => (await import('./config.js')).getConfig;

  beforeEach(() => {
    vi.resetModules();
    loadEnvFile.mockReset();
    vi.stubEnv('DATABASE_URL', DATABASE_URL);
    vi.stubEnv('JWT_SECRET', JWT_SECRET);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('in production never reads a .env file', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect((await fresh())().nodeEnv).toBe('production');
    expect(loadEnvFile).not.toHaveBeenCalled();
  });

  it('outside production reads the .env of the repository, when there is one', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    (await fresh())();
    const file = resolve(__dirname, '../../../../../.env');
    expect(loadEnvFile.mock.calls).toEqual(existsSync(file) ? [[file]] : []);
  });

  it('reads the settings once and gives the same ones afterwards', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const getConfig = await fresh();
    const first = getConfig();
    vi.stubEnv('LOG_LEVEL', 'debug');
    expect(getConfig()).toBe(first);
  });

  it('stops on a bad value, and tries again at the next call', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('JWT_SECRET', '');
    const getConfig = await fresh();
    expect(getConfig).toThrow('JWT_SECRET: is missing');
    vi.stubEnv('JWT_SECRET', JWT_SECRET);
    expect(getConfig().jwtSecret).toBe(JWT_SECRET);
  });
});
