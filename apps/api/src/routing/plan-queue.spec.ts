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
    expect(await Promise.all(['a', 'b', 'c'].map((n) => queue.run(n, job(n))))).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(events).toEqual(['a', 'b', 'c'].flatMap((n) => [`${n} starts`, `${n} ends`]));
  });

  it('a failed job rejects its own request and the next one still runs', async () => {
    const queue = new PlanQueue();
    const failed = queue.run('u1', async () => {
      await tick();
      throw new Error('broken');
    });
    const thrown = queue.run('u2', () => {
      throw new Error('broken at once');
    });
    const next = queue.run('u3', async () => 'ok');
    await expect(failed).rejects.toThrow('broken');
    await expect(thrown).rejects.toThrow('broken at once');
    await expect(next).resolves.toBe('ok');
  });

  it('shutdown: the waiting jobs are refused, and it waits for the running one', async () => {
    const queue = new PlanQueue();
    const started: string[] = [];
    let end!: () => void;
    const running = queue.run('u4', async () => {
      started.push('running');
      await new Promise<void>((r) => (end = r));
      return 'saved';
    });
    const waiting = queue.run('u5', async () => started.push('waiting'));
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
    await expect(queue.run('u6', async () => started.push('late'))).rejects.toThrow('stopping');
    expect(started).toEqual(['running']);
  });

  it('one job per user, waiting or running: the second is refused at once with 429', async () => {
    const queue = new PlanQueue();
    const first = queue.run('sara', tick);
    const other = queue.run('omar', tick);
    let ran = false;
    const again = async () => {
      ran = true;
    };
    await expect(queue.run('sara', again)).rejects.toMatchObject({ code: 'ERR-API-02' });
    await expect(queue.run('omar', again)).rejects.toMatchObject({ code: 'ERR-API-02' });
    expect(ran).toBe(false);
    await Promise.all([first, other]);
    await queue.run('sara', again);
    expect(ran).toBe(true);
  });

  it('a user whose job failed can ask again', async () => {
    const queue = new PlanQueue();
    await expect(queue.run('sara', () => Promise.reject(new Error('broken')))).rejects.toThrow();
    await expect(queue.run('sara', async () => 'ok')).resolves.toBe('ok');
  });

  it('one running and 5 waiting; the sixth waiting job is refused, until one ends', async () => {
    const queue = new PlanQueue();
    const ends: (() => void)[] = [];
    const job = () => new Promise<void>((r) => ends.push(r));
    const jobs = ['a', 'b', 'c', 'd', 'e', 'f'].map((user) => queue.run(user, job));
    await expect(queue.run('g', job)).rejects.toMatchObject({ code: 'ERR-API-02' });
    await tick();
    ends[0]!();
    await jobs[0];
    jobs.push(queue.run('g', job));
    for (let i = 1; i < jobs.length; i++) {
      await tick();
      ends[i]!();
      await jobs[i];
    }
    expect(ends).toHaveLength(7);
  });
});
