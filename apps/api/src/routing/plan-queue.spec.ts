import { describe, expect, it } from 'vitest';
import { PlanQueue } from './plan-queue';

const tick = () => new Promise((r) => setTimeout(r, 1));

describe('PlanQueue (SDD 5.10.3)', () => {
  it('runs the jobs one at a time, in the order asked', async () => {
    const queue = new PlanQueue();
    const events: string[] = [];
    const job = (name: string) => async () => {
      events.push(`${name} starts`);
      await tick();
      events.push(`${name} ends`);
      return name;
    };
    expect(await Promise.all(['a', 'b', 'c'].map((n) => queue.run(job(n))))).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(events).toEqual(['a', 'b', 'c'].flatMap((n) => [`${n} starts`, `${n} ends`]));
  });

  it('a failed job rejects its own request and the next one still runs', async () => {
    const queue = new PlanQueue();
    const failed = queue.run(async () => {
      await tick();
      throw new Error('broken');
    });
    const thrown = queue.run(() => {
      throw new Error('broken at once');
    });
    const next = queue.run(async () => 'ok');
    await expect(failed).rejects.toThrow('broken');
    await expect(thrown).rejects.toThrow('broken at once');
    await expect(next).resolves.toBe('ok');
  });
});
