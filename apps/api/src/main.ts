import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ConfigError, getConfig } from './core/config/config';
import type { AppConfig } from './core/config/config.schema';
import { DatabaseUnavailableError } from './core/prisma/prisma.service';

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

async function bootstrap(): Promise<void> {
  const config = loadConfigOrExit();
  // abortOnError: false lets a start-up failure reach the catch below instead of aborting the process.
  const app = await NestFactory.create(AppModule, { abortOnError: false });
  // SDD 5.6: every endpoint lives under /api/v1.
  app.setGlobalPrefix('api/v1');
  // Ctrl+C or a container stop closes the app, so PrismaService disconnects cleanly.
  app.enableShutdownHooks();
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
  await app.listen(config.port);
}

void bootstrap();
