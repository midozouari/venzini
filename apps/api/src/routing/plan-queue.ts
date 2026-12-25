import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { closingError } from './plan-solver';

/**
 * One plan generation at a time, first come, first served (SDD 5.10.3: "requests queue"). The whole job
 * waits, reads included, so each one uses the newest data when its turn comes. A failed job rejects its
 * own request only; a job whose client has gone still ends normally. In memory: v1 runs one API instance.
 */
@Injectable()
export class PlanQueue implements OnModuleDestroy {
  private last: Promise<unknown> = Promise.resolve();
  private closing = false;

  run<T>(job: () => Promise<T>): Promise<T> {
    const result = this.last.then(() => {
      if (this.closing) throw closingError();
      return job();
    });
    // The next job waits for this one to end, whatever its outcome.
    this.last = result.catch(() => undefined);
    return result;
  }

  /**
   * Shutdown: the waiting jobs are refused. The running one ends first (PlanSolver stops its calculation; a
   * plan already being saved is saved), because Nest closes the database only after this module.
   */
  async onModuleDestroy(): Promise<void> {
    this.closing = true;
    await this.last;
  }
}
