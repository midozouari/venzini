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

  it('shutdown: the waiting jobs are refused, and it waits for the running one', async () => {
    const queue = new PlanQueue();
    const started: string[] = [];
    let end!: () => void;
    const running = queue.run(async () => {
      started.push('running');
      await new Promise<void>((r) => (end = r));
      return 'saved';
    });
    const waiting = queue.run(async () => started.push('waiting'));
    const refused = expect(waiting).rejects.toThrow('The API is stopping');
    await tick();
    let closed = false;
    const closing = queue.onModuleDestroy().then(() => (closed = true));
    await tick();
    expect(closed).toBe(false);
    end();
    await expect(running).resolves.toBe('saved');
    await refused;
    await closing;
    await expect(queue.run(async () => started.push('late'))).rejects.toThrow('stopping');
    expect(started).toEqual(['running']);
  });
});
