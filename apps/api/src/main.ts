import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ConfigError, getConfig } from './core/config/config';
import type { AppConfig } from './core/config/config.schema';

/** SDD 6.4: validate the configuration before anything starts; a bad value stops the API here. */
function loadConfigOrExit(): AppConfig {
  try {
    return getConfig();
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(`Venzini API cannot start. ${error.message}`);
    process.exit(1);
  }
}

async function bootstrap(): Promise<void> {
  const config = loadConfigOrExit();
  const app = await NestFactory.create(AppModule);
  // SDD 5.6: every endpoint lives under /api/v1.
  app.setGlobalPrefix('api/v1');
  await app.listen(config.port);
}

void bootstrap();
