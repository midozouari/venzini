// P6-T5 flow test of UC-05 "Generate the delivery plan" (Requirement Elicitation 10, UC-05; SRS FR-11, FR-12,
// FR-25 to FR-42, FR-78; SDD SEQ-02, SM-01, API-07, API-11, API-12, API-P2), step by step through the real
// API and PostgreSQL, on the demo clock (02 Nov 2026 08:00 Tunis time). The steps build on each other:
// exceptions before the resources are there, the main flow, changed resources, then a decided day.
import { formatMessage, type PlanView } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { usePlanSuite } from '../support/plan-suite';

const DAY = '2026-11-04'; // a forecast day without resources or plan
const { post, get, generate, saveResources, copyResources, decide } = usePlanSuite();

const errorOf = (res: { status: number; body: { error: { code: string } } }) => [
  res.status,
  res.body.error.code,
];

describe('UC-05 Generate the delivery plan: resources, plan, change, new plan, decided', () => {
  let first: PlanView;
  let second: PlanView;

  it('precondition: only the manager generates; the day has no plan to show yet', async () => {
    expect(errorOf(await post(DAY, 'dispatcher'))).toEqual([403, 'ERR-AUTH-04']);
    expect(errorOf(await post(DAY, 'admin'))).toEqual([403, 'ERR-AUTH-04']);
    expect(errorOf(await get(`?day=${DAY}`))).toEqual([404, 'ERR-API-01']);
  });

  it('exception: no resources uploaded, then resources without any tanker', async () => {
    expect(errorOf(await post(DAY))).toEqual([422, 'ERR-PLAN-02']);
    await saveResources(DAY, { drivers: [{ driver_id: 'D-01', available: true }] });
    const res = await post(DAY);
    expect(errorOf(res)).toEqual([422, 'ERR-PLAN-01']);
    expect((res.body as { error: { message: string } }).error.message).toContain('no tankers');
    expect(errorOf(await get(`?day=${DAY}`))).toEqual([404, 'ERR-API-01']);
  });

  it('main flow: the dispatcher saves the resources, the manager generates a draft', async () => {
    await copyResources(DAY);
    first = await generate(DAY);
    expect(first.plan).toMatchObject({
      delivery_day: DAY,
      status: 'draft',
      kind: 'optimal',
      version: 1,
      resources_changed: false,
    });
    expect(first.routes.length).toBeGreaterThan(0);
    for (const stop of first.routes.flatMap((r) => r.stops)) {
      expect(stop.decision_status).toBe('pending');
      expect(stop.reason).not.toBe('');
    }
  });

  it('the plan reads the same by day and by ID', async () => {
    expect((await get(`?day=${DAY}`)).body).toEqual(first);
    expect((await get(`/${first.plan.plan_id}`)).body).toEqual(first);
  });

  it('alternative flow: the resources change, the plan says so, and is generated again', async () => {
    const tanker = first.routes[0]!.tanker_id;
    await saveResources(DAY, { tankers: [{ tanker_id: tanker, available: false }] });
    const flagged = (await get(`?day=${DAY}`)).body as PlanView;
    expect(flagged.plan.resources_changed).toBe(true);
    second = await generate(DAY);
    expect(second.plan.resources_changed).toBe(false);
    expect(second.plan.resource_version_id).not.toBe(first.plan.resource_version_id);
    expect(second.routes.map((r) => r.tanker_id)).not.toContain(tanker);
    expect((await get(`?day=${DAY}`)).body).toEqual(second);
    // The replaced plan stays readable.
    expect((await get(`/${first.plan.plan_id}`)).status).toBe(200);
  });

  it('exception: once a delivery is decided, no new plan; the decided one is still shown', async () => {
    await decide(DAY, 'partly_decided');
    const partly = await post(DAY);
    expect(errorOf(partly)).toEqual([409, 'ERR-VAL-04']);
    await decide(DAY, 'decided');
    const decided = await post(DAY);
    expect(errorOf(decided)).toEqual([409, 'ERR-VAL-04']);
    expect((decided.body as { error: { message: string } }).error.message).toBe(
      formatMessage('ERR-VAL-04', { day: '04 Nov 2026' }),
    );
    const shown = (await get(`?day=${DAY}`)).body as PlanView;
    expect([shown.plan.plan_id, shown.plan.status]).toEqual([second.plan.plan_id, 'decided']);
  });
});
