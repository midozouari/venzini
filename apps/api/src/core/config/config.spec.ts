import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig } from './config';

const DATABASE_URL = 'postgresql://venzini_app:app-secret-123@localhost:5433/venzini';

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
      DATABASE_URL,
      LOG_LEVEL: 'debug',
      LOG_FILE_DIR: '/app/logs',
    });
    expect(config).toEqual({
      nodeEnv: 'production',
      port: 8081,
      databaseUrl: DATABASE_URL,
      logLevel: 'debug',
      logFileDir: '/app/logs',
      providers: { weather: 'simulated', events: 'simulated', distance: 'simulated' },
    });
    expect(Object.isFrozen(config)).toBe(true);
  });

  it('applies the defaults when optional values are unset', () => {
    expect(parseConfig({ DATABASE_URL })).toEqual({
      nodeEnv: 'development',
      port: 3000,
      databaseUrl: DATABASE_URL,
      logLevel: 'info',
      logFileDir: undefined,
      providers: { weather: 'simulated', events: 'simulated', distance: 'simulated' },
    });
  });

  it('treats an empty value as unset (PORT= keeps the default)', () => {
    expect(parseConfig({ DATABASE_URL, PORT: '', NODE_ENV: '', LOG_LEVEL: '' })).toMatchObject({
      port: 3000,
      nodeEnv: 'development',
      logLevel: 'info',
    });
  });

  it('accepts a postgres:// URL and a Windows log folder', () => {
    const config = parseConfig({
      DATABASE_URL: 'postgres://u:p@h:5432/db',
      LOG_FILE_DIR: 'C:\\logs',
    });
    expect(config.databaseUrl).toBe('postgres://u:p@h:5432/db');
    expect(config.logFileDir).toBe('C:\\logs');
  });

  it.each(['abc', '0', '70000', '3.5', '-1'])('rejects PORT=%s', (port) => {
    expect(configError({ DATABASE_URL, PORT: port }).problems).toEqual([
      'PORT: must be a whole number between 1 and 65535',
    ]);
  });

  it('rejects an unknown NODE_ENV', () => {
    expect(configError({ DATABASE_URL, NODE_ENV: 'staging' }).problems).toEqual([
      'NODE_ENV: must be one of development, production, test',
    ]);
  });

  it('rejects an unknown LOG_LEVEL and a relative LOG_FILE_DIR', () => {
    expect(configError({ DATABASE_URL, LOG_LEVEL: 'loud', LOG_FILE_DIR: 'logs' }).problems).toEqual(
      [
        'LOG_LEVEL: must be one of fatal, error, warn, info, debug, trace, silent',
        'LOG_FILE_DIR: must be an absolute folder path',
      ],
    );
  });

  it('accepts only the simulated provider adapters in v1 (SDD 5.6.6, NFR-15)', () => {
    expect(
      configError({ DATABASE_URL, PROVIDER_WEATHER: 'openweather', PROVIDER_DIST: 'osrm' })
        .problems,
    ).toEqual([
      'PROVIDER_WEATHER: must be one of simulated',
      'PROVIDER_DIST: must be one of simulated',
    ]);
    expect(parseConfig({ DATABASE_URL, PROVIDER_EVENTS: 'simulated' }).providers.events).toBe(
      'simulated',
    );
  });

  it.each([
    ['unset', undefined],
    ['empty', ''],
  ])('reports DATABASE_URL as missing when %s', (_, value) => {
    expect(configError({ DATABASE_URL: value }).problems).toEqual(['DATABASE_URL: is missing']);
  });

  it('rejects a DATABASE_URL that is not a postgresql:// URL', () => {
    expect(configError({ DATABASE_URL: 'mysql://u:p@h/db' }).problems).toEqual([
      'DATABASE_URL: must be a postgresql:// connection URL',
    ]);
  });

  it('lists every invalid variable at once', () => {
    const error = configError({ NODE_ENV: 'staging', PORT: '99999' });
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
    const secrets = ['topsecret-pw', 'staging-secret', 'port-secret', 'loud-secret', 'dir-secret'];
    const error = configError({
      DATABASE_URL: 'mysql://venzini_app:topsecret-pw@db/venzini',
      NODE_ENV: 'staging-secret',
      PORT: 'port-secret',
      LOG_LEVEL: 'loud-secret',
      LOG_FILE_DIR: 'dir-secret',
    });
    expect(error.problems).toHaveLength(5);
    for (const secret of secrets) expect(error.message).not.toContain(secret);
  });
});
