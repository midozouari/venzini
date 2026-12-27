// P7 Build 3: the queue of the plan calculations through HTTP (SDD 5.10.3, NFR-26, SEC-P6-03): two users at the same
// moment, one user twice, and one job more than the queue takes.
import { ERRORS, type PlanView } from '@venzini/contracts';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanQueue } from '../../src/routing/plan-queue';
import { until } from '../support/day-lock';
import { DAY, usePlanSuite } from '../support/plan-suite';

const { suite, solver, startAgain, post, get, postEdit, anotherManager, everyRow } = usePlanSuite({
  reuse: true,
});

type Answer = Awaited<ReturnType<typeof postEdit>>;
const outcome = (res: Answer) => [res.status, res.body.error?.code];
const OK = [200, undefined];
const TOO_MANY = [429, 'ERR-API-02'];

let plan: PlanView;
let others: { cookie: string }[];
beforeAll(async () => {
  others = [];
  for (let i = 1; i <= 6; i++) others.push(await anotherManager(`manager-${i}`));
});
beforeEach(async () => {
  plan = await startAgain();
});

const quantity = (litres: number, index = 0) => {
  const stop = plan.routes.flatMap((r) => r.stops)[index]!;
  return {
    kind: 'quantity',
    expected_version: plan.plan.version,
    stop_id: stop.stop_id,
    fuel_type_id: stop.quantities[0]!.fuel_type_id,
    litres,
  };
};
const send = (body: object, as?: { cookie: string }) => postEdit(plan.plan.plan_id, body, as);

/** Runs `while` once the first calculation has started, and holds it until then. */
async function during<T>(first: () => Promise<T>, work: () => Promise<void>): Promise<T> {
  solver.during = work;
  return first();
}

/** Waits until the queue was asked `n` more times. */
function queued() {
  const spy = vi.spyOn(suite.app.get(PlanQueue), 'run');
  return {
    reach: (n: number) =>
      until(() => Promise.resolve(spy.mock.calls.length >= n), `${n} jobs to be asked`),
    end: () => spy.mockRestore(),
  };
}

describe('two users at the same moment', () => {
  it('on the same plan: the first is saved, the second is refused at its turn', async () => {
    const queue = queued();
    let second: Promise<Answer> | undefined;
    const first = await during(
      () => send(quantity(2_000)),
      async () => {
        second = Promise.resolve(send(quantity(3_000), others[0]));
        await queue.reach(2);
      },
    );
    expect(outcome(first)).toEqual(OK);
    expect(outcome(await second!)).toEqual([409, 'ERR-API-03']);
    expect((await get(`?day=${DAY}`)).body).toEqual(first.body);
    queue.end();
  });

  it('an edit without the queue during the calculation wins; the re-plan writes nothing', async () => {
    const route = plan.routes.find((r) => r.stops.length > 1)!;
    let edited: Answer | undefined;
    let rows: object | undefined;
    const res = await during(
      () => send(quantity(2_000)),
      async () => {
        edited = await send(
          {
            kind: 'reorder',
            expected_version: plan.plan.version,
            stop_id: route.stops[0]!.stop_id,
            position: 2,
          },
          others[0],
        );
        rows = await everyRow();
      },
    );
    expect(outcome(edited!)).toEqual(OK);
    expect(outcome(res)).toEqual([409, 'ERR-API-03']);
    expect(await everyRow()).toEqual(rows);
  });
});

describe('one user twice', () => {
  it('the second calculation is refused at once with 429, and works after the first', async () => {
    let refused: Answer[] = [];
    const first = await during(
      () => send(quantity(2_000)),
      async () => {
        refused = [await send(quantity(3_000)), await post(DAY)];
      },
    );
    expect(refused.map(outcome)).toEqual([TOO_MANY, TOO_MANY]);
    expect(refused[0]!.body.error.message).toBe(ERRORS['ERR-API-02'].message);
    expect(outcome(first)).toEqual(OK);
    plan = first.body as PlanView;
    expect(outcome(await send(quantity(3_000)))).toEqual(OK);
  });
});

describe('a full queue', () => {
  it('5 wait behind the running one; the sixth waiting job is refused, the others end', async () => {
    const queue = queued();
    const waiting: Promise<Answer>[] = [];
    let sixth: Answer | undefined;
    const first = await during(
      () => send(quantity(2_000)),
      async () => {
        for (const [i, other] of others.slice(0, 5).entries()) {
          waiting.push(Promise.resolve(send(quantity(3_000), other)));
          await queue.reach(i + 2);
        }
        sixth = await send(quantity(3_000), others[5]);
      },
    );
    expect(outcome(sixth!)).toEqual(TOO_MANY);
    expect(outcome(first)).toEqual(OK);
    // Their plan was replaced: each is refused at its turn, without a calculation.
    expect((await Promise.all(waiting)).map(outcome)).toEqual(
      waiting.map(() => [409, 'ERR-API-03']),
    );
    plan = first.body as PlanView;
    expect(outcome(await send(quantity(4_000), others[5]))).toEqual(OK);
    queue.end();
  });
});
