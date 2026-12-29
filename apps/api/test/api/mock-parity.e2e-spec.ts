// P4-T6, P6-T5, P8-T1: the real API side of the mock/API parity check, for all 23 endpoints. The cases are the
// shared tables in @venzini/sample-data/parity, which the mock runs too (apps/web/src/mocks/parity.test.ts): same
// request, same status, error code and error field, and good answers read by the same strict schemas. Each table
// runs in order, once, from its own fresh seed, on the demo clock (02 Nov 2026 08:00 Tunis time).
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
} from '@venzini/sample-data/parity';
import { describe, expect, it } from 'vitest';
import { FixedClock } from '../../src/testing/fixed-clock';
import { useApiSuite } from '../support/api-suite';
import { DEMO_PASSWORD } from '../support/route-cases';

describe.each([
  ['Phase 4', PHASE_4_CASES],
  ['Phase 6', PHASE_6_CASES],
  ['Phase 7', PHASE_7_CASES],
  ['Phase 8', PHASE_8_CASES],
] as const)(
  '%s parity with the mock: same status, code, field and content (shared table)',
  (_phase, cases) => {
    const suite = useApiSuite({ clock: new FixedClock('2026-11-02T07:00:00.000Z') });

    const currentPlan = async () => {
      const req = suite.http().get('/api/v1/plans?day=2026-11-03');
      return PlanView.parse((await req.set('Cookie', await suite.loginAs('manager'))).body);
    };

    it.each(cases.map((c) => [`${c.endpoint} ${c.name}`, c] as const))('%s', async (_, c) => {
      const method = c.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch';
      const made = c.fromPlan ? c.fromPlan(await currentPlan()) : c;
      const body = withPassword(made.body, DEMO_PASSWORD);
      let req = suite.http()[method](`/api/v1${made.path}`);
      if (c.csrf !== false) req = req.set(CSRF_HEADER, CSRF_VALUE);
      if (c.as !== 'none') req = req.set('Cookie', await suite.loginAs(c.as));
      const res = await (body === undefined ? req : req.send(body as object));
      const answer: unknown = res.text ? res.body : null;
      expect(outcomeOf(c, res.status, answer), res.text).toEqual(expectedOf(c));
      expect(answerProblems(c, res.status, answer)).toEqual([]);
      if (c.content) expect(answer).toMatchObject(c.content);
    });
  },
);
