import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { ConfigError, getConfig } from './core/config/config';
import type { AppConfig } from './core/config/config.schema';
import { notFoundFallback } from './core/errors/not-found.fallback';
import { DatabaseUnavailableError } from './core/prisma/prisma.service';
import { setupSwagger } from './core/swagger/swagger';

/** Prints why the API cannot start and stops it with a non-zero exit code. */
function stop(message: string): never {
  console.error(`Venzini API cannot start. ${message}`);
  process.exit(1);
}

/** SDD 6.4: validate the configuration before anything starts; a bad value stops the API here. */
function loadConfigOrExit(): AppConfig {
  try {
    return getConfig();
  } catch (error) {
    if (error instanceof ConfigError) stop(error.message);
    throw error;
  }
}

/**
 * Ctrl+C or a container stop closes the app (PrismaService disconnects) and exits with code 0.
 * Used instead of Nest's enableShutdownHooks, which re-sends the signal after closing; on Windows
 * that ends the process with code 1 even after a clean shutdown.
 */
function closeOnSignals(app: INestApplication): void {
  let closing = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (closing) return;
    closing = true;
    app.get(Logger).log(`${signal} received, shutting down`, 'Bootstrap');
    app.close().then(
      () => process.exit(0),
      (error: unknown) => {
        console.error('Venzini API did not shut down cleanly.', error);
        process.exit(1);
      },
    );
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

async function bootstrap(): Promise<void> {
  const config = loadConfigOrExit();
  // abortOnError: false lets a start-up failure reach the catch below instead of aborting the process.
  // bufferLogs: Nest's own start-up messages wait for the pino logger, so they are JSON lines too.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    abortOnError: false,
    bufferLogs: true,
  });
  app.useLogger(app.get(Logger));
  // No X-Powered-By header: it only tells a client which framework runs here (OWASP A05).
  app.disable('x-powered-by');
  // SDD 5.6: every endpoint lives under /api/v1.
  app.setGlobalPrefix('api/v1');
  // Swagger UI at /api/docs only outside production (SDD 5.11.4 "dev profile only", OWASP A05).
  if (config.nodeEnv !== 'production') setupSwagger(app);
  closeOnSignals(app);
  try {
    // Runs onModuleInit: PrismaService checks the database here (fail fast).
    await app.init();
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) {
      await app.close().catch(() => undefined);
      stop(`${error.message}\nStart the database with pnpm db:up and check DATABASE_URL in .env.`);
    }
    throw error;
  }
  // Registered after init, so it comes after every route, Swagger included: unknown paths outside
  // /api/v1 get ERR-API-01 in the JSON error body instead of Express's HTML page.
  app.use(notFoundFallback);
  await app.listen(config.port);
}

void bootstrap();
