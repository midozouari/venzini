import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import type { AppConfig } from './core/config/config.schema';
import { notFoundFallback } from './core/errors/not-found.fallback';
import { DOCS_PATH, setupSwagger } from './core/swagger/swagger';

/** SDD 5.6.1: a JSON body over 256 KB (262,144 bytes) is refused with 413 ERR-VAL-02. */
export const JSON_BODY_LIMIT = '256kb';

/** The map tile server (SDD 5.6.6, 6.1.4 A05), the only outside source of images. */
const TILE_SERVER = 'https://tile.openstreetmap.org';

/**
 * Security headers (SDD 6.1.4 A05) on every API response: a strict Content-Security-Policy, nosniff,
 * no referrer and no framing. HSTS comes from nginx, which knows if the request used HTTPS; the pages get
 * their headers there too (docker/web/nginx.conf).
 */
function securityHeaders(relaxedForSwaggerUi: boolean) {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', TILE_SERVER],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        // Swagger UI (development only) starts itself with an inline script and inline styles.
        ...(relaxedForSwaggerUi
          ? { scriptSrc: ["'self'", "'unsafe-inline'"], styleSrc: ["'self'", "'unsafe-inline'"] }
          : {}),
      },
    },
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'no-referrer' },
    hsts: false,
  });
}

/**
 * Everything that turns a created Nest app into the Venzini API, shared by main.ts and the API tests so
 * they test exactly what runs. Ends with app.init(): PrismaService checks the database there and throws
 * DatabaseUnavailableError if it does not answer (fail fast).
 */
export async function setupApp(app: NestExpressApplication, config: AppConfig): Promise<void> {
  app.useLogger(app.get(Logger));
  // No X-Powered-By header: it only tells a client which framework runs here (OWASP A05).
  app.disable('x-powered-by');
  // Behind nginx, the address of a request (rate limits, security log) is the one nginx saw. A number of
  // proxies, not `true`: an address that the client itself wrote is never believed.
  app.set('trust proxy', config.trustedProxies);
  // Replaces Nest's default JSON parser (Express's 100 KB limit).
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT });
  const strict = securityHeaders(false);
  if (config.nodeEnv === 'production') {
    app.use(strict);
  } else {
    // The Swagger UI pages only get the relaxed policy, and only outside production.
    const relaxed = securityHeaders(true);
    const docs = `/${DOCS_PATH}`;
    app.use((req: { path: string }, res: unknown, next: () => void) => {
      const isDocs = req.path === docs || req.path.startsWith(`${docs}/`);
      (isDocs ? relaxed : strict)(req as never, res as never, next);
    });
  }
  // CORS stays off (no enableCors): the web app is served from the same origin (SDD 6.1.4).
  // SDD 5.6: every endpoint lives under /api/v1.
  app.setGlobalPrefix('api/v1');
  // Swagger UI at /api/docs only outside production (SDD 5.11.4 "dev profile only", OWASP A05).
  if (config.nodeEnv !== 'production') setupSwagger(app);
  await app.init();
  // Registered after init, so it comes after every route, Swagger included: unknown paths outside
  // /api/v1 get ERR-API-01 in the JSON error body instead of Express's HTML page.
  app.use(notFoundFallback);
}
