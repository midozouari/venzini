// P4-T6: the setup every resources and trips API test file shared as a copy: its own schema with the seed,
// the Nest app (on an optional fixed clock), an owner connection for gray-box checks, the rate limits reset
// before each test, and one cached session cookie per role. Call useApiSuite() once at the top of a file.
import type { NestExpressApplication } from '@nestjs/platform-express';
import { CSRF_HEADER, CSRF_VALUE } from '@venzini/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, expect } from 'vitest';
import { seed } from '../../prisma/seed-core';
import { ACCOUNTS, DEMO_PASSWORD } from './route-cases';
import {
  createTestApp,
  workersOf,
  resetRateLimits,
  type TestAppOptions,
  TestSchema,
} from './test-app';

export type Role = keyof typeof ACCOUNTS;

export interface ApiSuite {
  readonly schema: TestSchema;
  /** The Nest app; set once beforeAll has run. */
  readonly app: NestExpressApplication;
  /** A connection as the schema owner, for gray-box reads and setup in SQL. */
  readonly db: Client;
  http(): ReturnType<typeof request>;
  /** Logs in once per role and returns the session cookie. */
  loginAs(role: Role): Promise<string>;
}

export function useApiSuite(
  options: Pick<
    TestAppOptions,
    'clock' | 'logLines' | 'configure' | 'forecastEngine' | 'routing' | 'purge'
  > = {},
): ApiSuite {
  const schema = new TestSchema();
  const cookies = new Map<Role, string>();
  let app: NestExpressApplication | undefined;
  let db: Client | undefined;

  beforeAll(async () => {
    await schema.create();
    await seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD });
    app = await createTestApp({ schema, ...options });
    db = new Client({ connectionString: schema.ownerUrl });
    await db.connect();
  }, 120_000);

  afterAll(async () => {
    await db?.end();
    await app?.close();
    await schema.drop();
  });

  beforeEach(() => resetRateLimits(suite.app));

  // P6-T6: whatever a test did, no routing worker is left running.
  afterEach(() => expect(workersOf(suite.app).running.size).toBe(0));

  const suite: ApiSuite = {
    schema,
    get app() {
      if (!app) throw new Error('useApiSuite: the app is not started yet');
      return app;
    },
    get db() {
      if (!db) throw new Error('useApiSuite: the database is not connected yet');
      return db;
    },
    http: () => request(suite.app.getHttpServer()),
    async loginAs(role) {
      const known = cookies.get(role);
      if (known) return known;
      const res = await request(suite.app.getHttpServer())
        .post('/api/v1/auth/login')
        .set(CSRF_HEADER, CSRF_VALUE)
        .send({ login: ACCOUNTS[role], password: DEMO_PASSWORD });
      expect(res.status, `login ${role}`).toBe(200);
      const cookie = (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
      cookies.set(role, cookie);
      return cookie;
    },
  };
  return suite;
}
