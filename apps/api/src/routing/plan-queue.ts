import { Injectable } from '@nestjs/common';

/**
 * One plan generation at a time, first come, first served (SDD 5.10.3: "requests queue"). The whole job
 * waits, reads included, so each one uses the newest data when its turn comes. A failed job rejects its
 * own request only; a job whose client has gone still ends normally. In memory: v1 runs one API instance.
 */
@Injectable()
export class PlanQueue {
  private last: Promise<unknown> = Promise.resolve();

  run<T>(job: () => Promise<T>): Promise<T> {
    const result = this.last.then(job);
    // The next job waits for this one to end, whatever its outcome.
    this.last = result.catch(() => undefined);
    return result;
  }
}
