// @vitest-environment node
// P4-T6, P6-T5, P8-T1: the mock side of the mock/API parity check, for all 23 endpoints. The cases are the shared
// tables in @venzini/sample-data/parity, which the real API runs too (apps/api/test/api/mock-parity.e2e-spec.ts):
// same request, same status, error code and error field, and good answers read by the same strict schemas.
// Each table runs in order, once, from the fixtures.
import { CSRF_HEADER, CSRF_VALUE, PlanView } from '@venzini/contracts';
import {
  answerProblems,
  expectedOf,
  outcomeOf,
  PHASE_4_CASES,
  PHASE_6_CASES,
  PHASE_7_CASES,
  PHASE_8_CASES,
  withPassword,
  type ParityCaller,
} from '@venzini/sample-data/parity';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { server } from './node';
import { store } from './store';

const BASE = 'http://localhost/api/v1';
const PASSWORD = 'venzini-demo';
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
  const res = await send('POST', '/auth/login', { login: LOGINS[as], password: PASSWORD }, true);
  expect(res.status, `login ${as}`).toBe(200);
}

async function currentPlan(): Promise<PlanView> {
  await actAs('manager');
  return PlanView.parse((await send('GET', '/plans?day=2026-11-03', undefined, true)).body);
}

describe.each([
  ['Phase 4', PHASE_4_CASES],
  ['Phase 6', PHASE_6_CASES],
  ['Phase 7', PHASE_7_CASES],
  ['Phase 8', PHASE_8_CASES],
] as const)(
  '%s parity with the API: same status, code, field and content (shared table)',
  (_phase, cases) => {
    beforeAll(() => store.reset());

    it.each(cases.map((c) => [`${c.endpoint} ${c.name}`, c] as const))('%s', async (_, c) => {
      const { path, body } = c.fromPlan ? c.fromPlan(await currentPlan()) : c;
      await actAs(c.as);
      const res = await send(c.method, path, withPassword(body, PASSWORD), c.csrf !== false);
      expect(outcomeOf(c, res.status, res.body), JSON.stringify(res.body)).toEqual(expectedOf(c));
      expect(answerProblems(c, res.status, res.body)).toEqual([]);
      if (c.content) expect(res.body).toMatchObject(c.content);
    });
  },
);
