import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { VenziniError } from '../core/errors/venzini-error';
import { isDatabaseTimeLimit } from '../core/prisma/prisma.service';
import { closingError, noPlan } from './plan-solver';

/** Jobs that may wait behind the running one (docs/phase-7-plan.md, Q6). */
const MAX_WAITING = 5;

/**
 * One plan calculation at a time, first come, first served (SDD 5.10.3: "requests queue"): new plans and
 * re-plans. The whole job waits, reads included, so each one uses the newest data when its turn comes. A failed
 * job rejects its own request only; a job whose client has gone still ends normally.
 *
 * A user has one job at a time, running or waiting, and at most 5 jobs wait; one more is refused at once with 429
 * ERR-API-02, so nobody can fill the queue (SEC-P6-03). In memory: v1 runs one API instance.
 */
@Injectable()
export class PlanQueue implements OnModuleDestroy {
  private last: Promise<unknown> = Promise.resolve();
  private closing = false;
  /** The users with a job, the running one included. */
  private readonly users = new Set<string>();

  async run<T>(userId: string, job: () => Promise<T>): Promise<T> {
    if (this.users.has(userId) || this.users.size > MAX_WAITING)
      throw new VenziniError('ERR-API-02');
    this.users.add(userId);
    const result = this.last
      .then(() => {
        if (this.closing) throw closingError();
        return job();
      })
      // The database was too slow: its transaction is undone, and the manager reads the same sentence.
      .catch((error: unknown) => {
        throw isDatabaseTimeLimit(error) ? noPlan('too_slow', error) : error;
      })
      .finally(() => this.users.delete(userId));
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
