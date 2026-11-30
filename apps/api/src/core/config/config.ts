import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { type AppConfig, envSchema, toAppConfig } from './config.schema';

/** Raised when the environment is invalid; the message lists every bad variable, never a value. */
export class ConfigError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

/**
 * Outside production, read the repo-root `.env` (the file Docker Compose reads, SDD 5.11.2) when it exists.
 * Variables already set in the environment win over the file.
 * The path is the same from src/ and dist/: apps/api/{src,dist}/core/config -> repo root.
 */
function loadDotEnv(env: NodeJS.ProcessEnv): void {
  if (env.NODE_ENV === 'production') return;
  const file = resolve(__dirname, '../../../../../.env');
  if (existsSync(file)) process.loadEnvFile(file);
}

/** Validates the environment (SDD 6.4). Throws a ConfigError listing every invalid or missing variable. */
export function parseConfig(env: NodeJS.ProcessEnv): AppConfig {
  const result = envSchema.safeParse(env);
  if (result.success) return toAppConfig(result.data);

  const problems = result.error.issues.map((issue) => {
    const name = String(issue.path[0] ?? '(unknown)');
    const raw = env[name];
    const reason = raw === undefined || raw === '' ? 'is missing' : issue.message;
    return `${name}: ${reason}`;
  });
  throw new ConfigError([...new Set(problems)]);
}

let cached: AppConfig | undefined;

/** Reads `.env`, validates once, and returns the same frozen config on every later call. */
export function getConfig(): AppConfig {
  if (!cached) {
    loadDotEnv(process.env);
    cached = parseConfig(process.env);
  }
  return cached;
}
