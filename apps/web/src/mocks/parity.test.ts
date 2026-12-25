// @vitest-environment node
// P4-T6, P6-T5: the mock side of the mock/API parity check for the endpoints of Phase 4 (API-06, API-07,
// API-08, API-P3) and Phase 6 (API-11, API-12, API-P2). The cases are the shared tables in
// @venzini/sample-data/parity, which the real API runs too (apps/api/test/api/mock-parity.e2e-spec.ts): same
// request, same status, error code and error field.
// Each table runs in order, once, from the fixtures.
import { CSRF_HEADER, CSRF_VALUE } from '@venzini/contracts';
import {
  expectedOf,
  outcomeOf,
  PHASE_4_CASES,
  PHASE_6_CASES,
  type ParityCaller,
} from '@venzini/sample-data/parity';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { server } from './node';
import { store } from './store';

const BASE = 'http://localhost/api/v1';
const LOGINS = { manager: 'sara.m', dispatcher: 'karim.b', admin: 'nadia.a' } as const;

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterAll(() => server.close());

async function send(method: string, path: string, body: unknown, csrf: boolean) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(csrf ? { [CSRF_HEADER]: CSRF_VALUE } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : null };
}

/** The mock keeps one session: log out, then log in as the case's caller. */
async function actAs(as: ParityCaller) {
  await send('POST', '/auth/logout', undefined, true);
  if (as === 'none') return;
  const res = await send(
    'POST',
    '/auth/login',
    { login: LOGINS[as], password: 'venzini-demo' },
    true,
  );
  expect(res.status, `login ${as}`).toBe(200);
}

describe.each([
  ['Phase 4', PHASE_4_CASES],
  ['Phase 6', PHASE_6_CASES],
] as const)(
  '%s parity with the API: same status, code and field (shared table)',
  (_phase, cases) => {
    beforeAll(() => store.reset());

    it.each(cases.map((c) => [`${c.endpoint} ${c.name}`, c] as const))('%s', async (_, c) => {
      await actAs(c.as);
      const res = await send(c.method, c.path, c.body, c.csrf !== false);
      expect(outcomeOf(c, res.status, res.body), JSON.stringify(res.body)).toEqual(expectedOf(c));
    });
  },
);
