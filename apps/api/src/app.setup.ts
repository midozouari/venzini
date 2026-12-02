import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import type { AppConfig } from './core/config/config.schema';
import { notFoundFallback } from './core/errors/not-found.fallback';
import { setupSwagger } from './core/swagger/swagger';

/**
 * Everything that turns a created Nest app into the Venzini API, shared by main.ts and the API tests so
 * they test exactly what runs. Ends with app.init(): PrismaService checks the database there and throws
 * DatabaseUnavailableError if it does not answer (fail fast).
 */
export async function setupApp(app: NestExpressApplication, config: AppConfig): Promise<void> {
  app.useLogger(app.get(Logger));
  // No X-Powered-By header: it only tells a client which framework runs here (OWASP A05).
  app.disable('x-powered-by');
  // SDD 5.6: every endpoint lives under /api/v1.
  app.setGlobalPrefix('api/v1');
  // Swagger UI at /api/docs only outside production (SDD 5.11.4 "dev profile only", OWASP A05).
  if (config.nodeEnv !== 'production') setupSwagger(app);
  await app.init();
  // Registered after init, so it comes after every route, Swagger included: unknown paths outside
  // /api/v1 get ERR-API-01 in the JSON error body instead of Express's HTML page.
  app.use(notFoundFallback);
}
