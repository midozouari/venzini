// P4-T6, P6-T5: the real API side of the mock/API parity check for the endpoints of Phase 4 (API-06, API-07,
// API-08, API-P3) and Phase 6 (API-11, API-12, API-P2), and Phase 7 (API-13 to API-18). The cases are the shared tables in
// @venzini/sample-data/parity, which the mock runs too (apps/web/src/mocks/parity.test.ts): same request,
// same status, error code and error field. Each table runs in order, once, from its own fresh seed, on the
// demo clock (02 Nov 2026 08:00 Tunis time).
import { CSRF_HEADER, CSRF_VALUE, PlanView } from '@venzini/contracts';
import {
  expectedOf,
  outcomeOf,
  PHASE_4_CASES,
  PHASE_6_CASES,
  PHASE_7_CASES,
} from '@venzini/sample-data/parity';
import { describe, expect, it } from 'vitest';
import { FixedClock } from '../../src/testing/fixed-clock';
import { useApiSuite } from '../support/api-suite';

describe.each([
  ['Phase 4', PHASE_4_CASES],
  ['Phase 6', PHASE_6_CASES],
  ['Phase 7', PHASE_7_CASES],
] as const)(
  '%s parity with the mock: same status, code and field (shared table)',
  (_phase, cases) => {
    const suite = useApiSuite({ clock: new FixedClock('2026-11-02T07:00:00.000Z') });

    const currentPlan = async () => {
      const req = suite.http().get('/api/v1/plans?day=2026-11-03');
      return PlanView.parse((await req.set('Cookie', await suite.loginAs('manager'))).body);
    };

    it.each(cases.map((c) => [`${c.endpoint} ${c.name}`, c] as const))('%s', async (_, c) => {
      const method = c.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch';
      const { path, body } = c.fromPlan ? c.fromPlan(await currentPlan()) : c;
      let req = suite.http()[method](`/api/v1${path}`);
      if (c.csrf !== false) req = req.set(CSRF_HEADER, CSRF_VALUE);
      if (c.as !== 'none') req = req.set('Cookie', await suite.loginAs(c.as));
      const res = await (body === undefined ? req : req.send(body as object));
      expect(outcomeOf(c, res.status, res.body), JSON.stringify(res.body)).toEqual(expectedOf(c));
    });
  },
);
