// P3-T9: one valid request per production route, keyed `Controller.handler` as the route scan names it.
// The TC-SEC-01 matrix (security-matrix.e2e-spec.ts) fails when a scanned route has no case here, or a
// case has no route, so a new route cannot be added without being tested for every role. The attack
// tests (security-attacks.e2e-spec.ts) build their injection requests from the same cases.
import type { NestExpressApplication } from '@nestjs/platform-express';
import { CSRF_HEADER, CSRF_VALUE, type PlanView } from '@venzini/contracts';
import type { Client } from 'pg';
import request from 'supertest';
import { planCalls } from './plan-calls';
import type { ScannedRoute } from './route-scan';

/** The demo password of the seeded accounts in the API tests. */
export const DEMO_PASSWORD = 'test-demo-password';

export const ACCOUNTS = { manager: 'sara.m', dispatcher: 'karim.b', admin: 'nadia.a' } as const;
export type Caller = 'none' | keyof typeof ACCOUNTS;
export const CALLERS: readonly Caller[] = ['none', 'manager', 'dispatcher', 'admin'];

export interface CaseContext {
  /** ID of a seeded account that only the matrix edits (youssef.t, a manager). */
  userId: string;
  /** A plan that can be edited, on a day of its own; not set while the cases are only listed. */
  plan?: PlanView;
  /** A plan to decide, on another day of its own. */
  toDecide?: PlanView;
  /** A new number on each call, for unique logins and station IDs. */
  next: () => number;
}

export interface RouteCase {
  params?: Record<string, string>;
  query?: Record<string, string>;
  body?: Record<string, unknown>;
}

/** An entry of the sample history, and its manager. */
export const SAMPLE_ENTRY = '1b4e0361-207a-4e42-b04a-5c3954f967f1';
const SAMPLE_MANAGER = '6b2adf3c-0622-4f07-9927-a04eb3a10060';

const pad = (n: number) => String(n).padStart(3, '0');

/** A valid new station (the SDD API-05 example), near the Tunis network. */
export const newStation = (id: string) => ({
  station_id: id,
  name: 'Lac 2 Centre',
  latitude: 36.8421,
  longitude: 10.2731,
  region: 'Tunis North',
  window_open: '06:00',
  window_close: '18:00',
  tanks: [
    { fuel_type_id: 'P95', capacity_l: 30000, safety_stock_l: 6000, current_level_l: 14200 },
    { fuel_type_id: 'DIESEL', capacity_l: 40000, safety_stock_l: 8000, current_level_l: 14200 },
  ],
});

const firstStop = (c: CaseContext) => c.plan?.routes[0]?.stops[0];

export const ROUTE_CASES: Record<string, (ctx: CaseContext) => RouteCase> = {
  'AuthController.login': () => ({ body: { login: 'sara.m', password: DEMO_PASSWORD } }),
  'AuthController.logout': () => ({}),
  'MeController.me': () => ({}),
  'HealthController.health': () => ({}),
  'ReferenceController.get': () => ({}),
  'UsersController.list': () => ({ query: { page: '1', page_size: '50' } }),
  'UsersController.create': (c) => ({
    body: {
      full_name: 'Matrix User',
      login: `matrix.${pad(c.next())}`,
      password: 'matrix-test-password',
      role: 'dispatcher',
    },
  }),
  'UsersController.update': (c) => ({
    params: { id: c.userId },
    body: { full_name: `Matrix Name ${pad(c.next())}` },
  }),
  'StationsController.list': () => ({ query: { status: 'active', page: '1', page_size: '50' } }),
  'StationsController.create': (c) => ({ body: newStation(`SM-${pad(c.next())}`) }),
  'StationsController.update': (c) => ({
    params: { id: 'ST001' },
    body: { name: `Matrix Station ${pad(c.next())}` },
  }),
  'NetworkController.get': () => ({ query: { day: '2026-11-03' } }),
  'ResourcesController.get': () => ({ params: { day: '2026-11-03' } }),
  // A day of its own, so the matrix's saves never change the seeded 03 Nov versions.
  'ResourcesController.save': (c) => ({
    params: { day: '2026-12-20' },
    body: {
      tankers: [],
      drivers: [],
      stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: c.next() }],
    },
  }),
  'TripsController.list': () => ({ query: { day: '2026-11-01', page: '1', page_size: '50' } }),
  // R-11, the seeded open trip of decided 01 Nov: each call corrects its departure (a new second each
  // time, all before any clock), so the trip stays departed and the request stays valid.
  'TripsController.update': (c) => ({
    params: { routeId: 'R-11' },
    body: {
      actual_departure: new Date(Date.UTC(2026, 10, 1, 4, 0, c.next() % 3600)).toISOString(),
    },
  }),
  'PlansController.generate': () => ({ body: { delivery_day: '2026-11-03' } }),
  'PlansController.ofDay': () => ({ query: { day: '2026-11-03' } }),
  'PlansController.byId': (c) => ({ params: { id: c.plan?.plan.plan_id ?? 'x' } }),
  // A stop dropped where it is: always valid, and it changes nothing, so the case can be sent again.
  'EditsController.edit': (c) => {
    const stop = firstStop(c);
    return {
      params: { id: c.plan?.plan.plan_id ?? 'x' },
      body: {
        kind: 'reorder',
        expected_version: 1,
        stop_id: stop?.stop_id ?? 'x',
        position: stop?.stop_order ?? 1,
      },
    };
  },
  'EditsController.limits': (c) => ({
    params: { id: c.plan?.plan.plan_id ?? 'x' },
    query: {
      stop: firstStop(c)?.stop_id ?? 'x',
      fuel: firstStop(c)?.quantities[0]?.fuel_type_id ?? 'x',
    },
  }),
  // Each is valid once: the manager approves one delivery, then all the others.
  'DecisionsController.decideStop': (c) => ({
    params: {
      id: c.toDecide?.plan.plan_id ?? 'x',
      stopId: c.toDecide?.routes[0]?.stops[0]?.stop_id ?? 'x',
    },
    body: { decision: 'approve', expected_version: 1 },
  }),
  'DecisionsController.decidePlan': (c) => ({
    params: { id: c.toDecide?.plan.plan_id ?? 'x' },
    body: { decision: 'approve_all', expected_version: 2 },
  }),
  'HistoryController.list': () => ({
    query: {
      from: '2026-10-01',
      to: '2026-11-03',
      type: 'modified',
      station: 'ST015',
      user: SAMPLE_MANAGER,
      q: 'sara',
      page: '1',
      page_size: '50',
    },
  }),
  'HistoryController.get': () => ({ params: { id: SAMPLE_ENTRY } }),
  'ForecastController.forecast': () => ({ query: { station: 'ST014', fuel: 'P95' } }),
  // Warehouse level, which both the manager and the dispatcher may read (D-17).
  'ForecastController.totals': () => ({ query: { level: 'warehouse', fuel: 'DIESEL' } }),
};

/** Makes `ctx.plan` or `ctx.toDecide`, on a day no other case touches. */
export async function editablePlan(
  app: NestExpressApplication,
  db: Client,
  day = '2026-11-04',
): Promise<PlanView> {
  const calls = planCalls({
    db,
    http: () => request(app.getHttpServer()),
    loginAs: async (role) => (await cookieOf(app, role))!,
  });
  await calls.copyResources(day);
  return calls.generate(day);
}

/** The route's path with its `:params` filled in. */
export function pathOf(route: ScannedRoute, params: Record<string, string> = {}): string {
  return route.path.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(params[name] ?? ''));
}

/** Sends one request for a route, with the CSRF header and an optional session cookie. */
export function send(
  app: NestExpressApplication,
  route: ScannedRoute,
  req: RouteCase,
  cookie: string | undefined,
): request.Test {
  const agent = request(app.getHttpServer());
  const method = route.method.toLowerCase() as 'get' | 'post' | 'patch' | 'put' | 'delete';
  let test = agent[method](pathOf(route, req.params)).set(CSRF_HEADER, CSRF_VALUE);
  if (cookie) test = test.set('Cookie', cookie);
  if (req.query) test = test.query(req.query);
  return req.body === undefined ? test : test.send(req.body);
}

/** Logs in as a role and returns a fresh session cookie, or nothing for 'none'. */
export async function cookieOf(
  app: NestExpressApplication,
  caller: Caller,
): Promise<string | undefined> {
  if (caller === 'none') return undefined;
  const res = await request(app.getHttpServer())
    .post('/api/v1/auth/login')
    .set(CSRF_HEADER, CSRF_VALUE)
    .send({ login: ACCOUNTS[caller], password: DEMO_PASSWORD });
  if (res.status !== 200) throw new Error(`login ${caller}: ${res.status}`);
  return (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
}
