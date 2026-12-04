import { SetMetadata } from '@nestjs/common';

const MINUTE_MS = 60_000;

/**
 * SDD 5.6.1 rate limits, counted per user once logged in, otherwise per IP (429 ERR-API-02):
 * - default: every route, 120 per minute;
 * - login: API-01 only, 10 per minute per IP (replaces the default there);
 * - plan: plan generation (Phase 6), 6 per minute per user (replaces the default there).
 * The counts are kept in memory, which is right for the one API instance of v1 (docs/security-checklist.md).
 */
export const RATE_LIMITS = {
  default: { limit: 120, ttl: MINUTE_MS },
  login: { limit: 10, ttl: MINUTE_MS },
  plan: { limit: 6, ttl: MINUTE_MS },
} as const;

export type RateLimitName = keyof typeof RATE_LIMITS;

/** The throttlers of ThrottlerModule.forRoot, one per rate limit. */
export const THROTTLERS = Object.entries(RATE_LIMITS).map(([name, limit]) => ({ name, ...limit }));

/** Metadata key: the rate limit a route uses instead of the default one. */
export const RATE_LIMIT = 'venzini:rate-limit';

/** A route counted against `login` or `plan` instead of `default`. */
export const RateLimit = (name: Exclude<RateLimitName, 'default'>) => SetMetadata(RATE_LIMIT, name);
