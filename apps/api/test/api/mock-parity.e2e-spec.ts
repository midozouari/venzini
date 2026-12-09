// P4-T6: the real API side of the mock/API parity check for the Phase 4 endpoints (API-06, API-07, API-08,
// API-P3). The cases are the shared table in @venzini/sample-data/parity, which the mock runs too
// (apps/web/src/mocks/parity.test.ts): same request, same status, error code and error field. They run in
// order, once, from the seed, on the demo clock (02 Nov 2026 08:00 Tunis time).
import { CSRF_HEADER, CSRF_VALUE } from '@venzini/contracts';
import { expectedOf, outcomeOf, PHASE_4_CASES } from '@venzini/sample-data/parity';
import { describe, expect, it } from 'vitest';
import { FixedClock } from '../../src/testing/fixed-clock';
import { useApiSuite } from '../support/api-suite';

const suite = useApiSuite({ clock: new FixedClock('2026-11-02T07:00:00.000Z') });

describe('Phase 4 parity with the mock: same status, code and field (shared table)', () => {
  it.each(PHASE_4_CASES.map((c) => [`${c.endpoint} ${c.name}`, c] as const))('%s', async (_, c) => {
    const method = c.method.toLowerCase() as 'get' | 'put' | 'patch';
    let req = suite.http()[method](`/api/v1${c.path}`);
    if (c.csrf !== false) req = req.set(CSRF_HEADER, CSRF_VALUE);
    if (c.as !== 'none') req = req.set('Cookie', await suite.loginAs(c.as));
    const res = await (c.body === undefined ? req : req.send(c.body as object));
    expect(outcomeOf(c, res.status, res.body), JSON.stringify(res.body)).toEqual(expectedOf(c));
  });
});
