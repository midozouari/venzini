import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '../../generated/prisma/client';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.schema';

/** Raised when the database cannot be reached at start; main.ts prints it and exits (fail fast). */
export class DatabaseUnavailableError extends Error {
  constructor(reason: string) {
    super(`The database is not reachable (DATABASE_URL): ${reason}`);
    this.name = 'DatabaseUnavailableError';
  }
}

/** Never let a connection string (and its password) reach a message. */
function redact(text: string): string {
  return text.replace(/postgres(?:ql)?:\/\/\S+/gi, '<DATABASE_URL>');
}

/** Prisma puts the useful part in `code` (e.g. ECONNREFUSED) and wraps the message in an invocation header. */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const code = (error as { code?: unknown }).code;
  const detail = error.message
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('Invalid `'))
    .join(' ');
  const parts = [detail, typeof code === 'string' ? `(${code})` : ''].filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : error.name;
}

/**
 * Prisma's `?schema=` URL parameter (default public): the driver adapter puts it in every query, and it
 * is removed from the connection string given to node-postgres. Used by the API tests (one schema per
 * test file, SDD 8.2); the dev and Docker databases use public.
 */
export function splitSchema(databaseUrl: string): { connectionString: string; schema?: string } {
  const url = new URL(databaseUrl);
  const schema = url.searchParams.get('schema');
  if (!schema) return { connectionString: databaseUrl };
  url.searchParams.delete('schema');
  return { connectionString: url.toString(), schema };
}

/**
 * SEC-P6-03: the time limits of the database, in ms. A query that takes longer, or waits longer for a lock, is stopped
 * by PostgreSQL itself, so it never keeps its connection. Prisma's own limits (2 s to get a connection, 5 s for a
 * transaction) were too short on a slow computer.
 */
export const DATABASE_LIMITS = { connection: 10_000, query: 10_000, transaction: 20_000 } as const;

/** Was it one of DATABASE_LIMITS? P2024 and P2028 are Prisma's, 57014 is PostgreSQL's stopped query. */
export function isDatabaseTimeLimit(error: unknown): boolean {
  const { code, meta, cause } = (error ?? {}) as Record<'code' | 'meta' | 'cause', unknown>;
  if (code === 'P2024' || code === 'P2028') return true;
  return /\b57014\b/.test(JSON.stringify([code, meta, cause]) ?? '');
}

/** True when a unique index or a primary key refused the row (P2002): it exists already. */
export function isDuplicate(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/**
 * The only database client of the API (SDD 5.5, ADR-03). Connects as the runtime role venzini_app
 * through DATABASE_URL, with a pool of 10 connections (SDD 5.10). Checked once at start; closed on shutdown.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    const { connectionString, schema } = splitSchema(config.databaseUrl);
    super({
      adapter: new PrismaPg(
        {
          connectionString,
          max: 10,
          connectionTimeoutMillis: DATABASE_LIMITS.connection,
          statement_timeout: DATABASE_LIMITS.query,
        },
        schema ? { schema } : undefined,
      ),
      transactionOptions: {
        maxWait: DATABASE_LIMITS.connection,
        timeout: DATABASE_LIMITS.transaction,
      },
    });
  }

  async onModuleInit(): Promise<void> {
    try {
      // The pool connects lazily, so run one query to prove the database answers now.
      await this.$queryRaw`SELECT 1`;
    } catch (error) {
      throw new DatabaseUnavailableError(redact(describe(error)));
    }
    this.logger.log('Connected to the database as the runtime role');
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
    this.logger.log('Disconnected from the database');
  }
}
