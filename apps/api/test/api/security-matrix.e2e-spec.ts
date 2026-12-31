// P3-T9 TC-SEC-01 (SDD 6.1.1, AC-01, SRS 16): the full role × endpoint matrix, generated from the route
// scan and ENDPOINT_ACCESS (packages/contracts). Every production route is called with no session and as
// the manager, the dispatcher and the admin:
// - public → its success status for everyone; no session → 401 ERR-AUTH-05;
// - a role listed in ENDPOINT_ACCESS → its success status; any other role → 403 ERR-AUTH-04.
// The case table (test/support/route-cases.ts) must name exactly the scanned routes, so a new route
// fails here until it has a case, and its expected cells always come from the matrix.
// Response contracts (backlog item from P3-T8): every success body parses against its route's
// @ZodResponse schema, made strict at every level, so no field beyond the contract can leak.
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  type Access,
  compareText,
  ENDPOINT_ACCESS,
  type EndpointId,
  formatMessage,
} from '@venzini/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { seed } from '../../prisma/seed-core';
import { deepStrict } from '@venzini/sample-data/parity';
import { DEMO_PASSWORD } from '../support/accounts';
import {
  CALLERS,
  type Caller,
  type CaseContext,
  cookieOf,
  editablePlan,
  ROUTE_CASES,
  send,
} from '../support/route-cases';
import { type ScannedRoute, scanRoutes } from '../support/route-scan';
import { createTestApp, resetRateLimits, TestSchema } from '../support/test-app';

const UNAUTHENTICATED = { error: { code: 'ERR-AUTH-05', message: formatMessage('ERR-AUTH-05') } };
const FORBIDDEN = { error: { code: 'ERR-AUTH-04', message: formatMessage('ERR-AUTH-04') } };

const schema = new TestSchema();
let app: NestExpressApplication;
let routes: Map<string, ScannedRoute>;
let counter = 0;
const ctx: CaseContext = { userId: '', next: () => ++counter };

beforeAll(async () => {
  await schema.create();
  await seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD });
  app = await createTestApp({ schema, testRoutes: false });
  routes = new Map(scanRoutes(app).map((r) => [r.route, r]));
  const db = new Client({ connectionString: schema.ownerUrl });
  await db.connect();
  const { rows } = await db.query<{ id: string }>(
    "SELECT id FROM app_user WHERE login = 'youssef.t'",
  );
  ctx.userId = rows[0]!.id;
  ctx.plan = await editablePlan(app, db);
  ctx.toDecide = await editablePlan(app, db, '2026-11-05');
  await db.end();
}, 120_000);

afterAll(async () => {
  await app?.close();
  await schema.drop();
});

beforeEach(() => resetRateLimits(app));

/** The expected status of one cell, from ENDPOINT_ACCESS only. */
function expectedStatus(access: Access, caller: Caller, success: number): number {
  if (access === 'public') return success;
  if (caller === 'none') return 401;
  return access.includes(caller) ? success : 403;
}

describe('TC-SEC-01: the case table covers exactly the registered routes', () => {
  it('every scanned route has a case, and every case a route', () => {
    expect([...routes.keys()].sort(compareText)).toEqual(
      Object.keys(ROUTE_CASES).sort(compareText),
    );
  });

  it('every route has an endpoint ID from ENDPOINT_ACCESS', () => {
    for (const route of routes.values()) {
      expect(Object.keys(ENDPOINT_ACCESS), route.route).toContain(route.endpoint);
    }
  });
});

describe('TC-SEC-01: role × endpoint, every cell (SDD 6.1.1)', () => {
  const cells = Object.keys(ROUTE_CASES).flatMap((route) =>
    CALLERS.map((caller) => [route, caller] as const),
  );

  it.each(cells)('%s as %s', async (key, caller) => {
    const route = routes.get(key)!;
    const access = ENDPOINT_ACCESS[route.endpoint as EndpointId];
    const success = route.response?.status ?? 204;
    const expected = expectedStatus(access, caller, success);

    const res = await send(app, route, ROUTE_CASES[key]!(ctx), await cookieOf(app, caller));

    expect(res.status, `${route.method} ${route.path}`).toBe(expected);
    if (expected === 401) expect(res.body).toEqual(UNAUTHENTICATED);
    if (expected === 403) expect(res.body).toEqual(FORBIDDEN);
    if (expected < 300) {
      if (route.response) {
        // Response contract: the documented schema, and no key beyond it at any level.
        expect(route.response.schema.safeParse(res.body).success).toBe(true);
        const strict = deepStrict(route.response.schema).safeParse(res.body);
        expect(strict.success, strict.error?.message).toBe(true);
      } else {
        // A success without a documented schema must have no body at all.
        expect(res.text).toBe('');
      }
    }
  });
});

describe('response contracts: deepStrict itself (white box)', () => {
  const Nested = z.object({ a: z.array(z.object({ b: z.object({ c: z.string() }).nullable() })) });

  it('accepts a body with exactly the contract keys', () => {
    expect(deepStrict(Nested).safeParse({ a: [{ b: { c: 'x' } }, { b: null }] }).success).toBe(
      true,
    );
  });

  it('refuses an extra key three levels down, which the plain contract would drop', () => {
    const leaked = { a: [{ b: { c: 'x', password_hash: '$argon2id$...' } }] };
    expect(Nested.safeParse(leaked).success).toBe(true);
    expect(deepStrict(Nested).safeParse(leaked).success).toBe(false);
  });
});
