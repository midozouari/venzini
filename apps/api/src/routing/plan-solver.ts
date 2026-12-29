import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { APP_CONFIG } from '../core/config/config.module';
import type { AppConfig } from '../core/config/config.schema';
import type { PlanOutcome, RoutingProblem } from './engine/routing-types';
import { VenziniError } from '../core/errors/venzini-error';
import { steadyNow } from './plan-engine';
import { PlanWorkerStarter } from './plan-worker-starter';

/** Refuses a plan because the API is stopping. */
export const closingError = () => new Error('The API is stopping: no plan is made');

/** Too slow or too large: refused with a sentence of its own, and the cause in the log. */
export const noPlan = (variant: 'too_slow' | 'too_large', cause: unknown) =>
  new VenziniError('ERR-PLAN-03', {}, { variant, cause });

/** How long after the time limit the worker may still answer, before it is stopped. */
export const ANSWER_GRACE_MS = 5_000;

/**
 * Runs the routing engine in a worker thread, so the API keeps answering while it calculates (SDD 5.10.2).
 * One new worker per plan, one at a time (PlanQueue): a crash or an endless loop never reaches the next plan.
 * No answer in time and not enough memory are ERR-PLAN-03 with their own sentence (P8-T6); every other failure is a
 * plain Error, so the client gets 500 ERR-SYS-01 with the general text. The cause is only logged. The worker is
 * always stopped before solve() ends.
 */
@Injectable()
export class PlanSolver implements OnModuleDestroy {
  private closing = false;
  private refuseRunning: ((reason: Error) => void) | null = null;

  constructor(
    private readonly workers: PlanWorkerStarter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async solve(problem: RoutingProblem): Promise<PlanOutcome> {
    if (this.closing) throw closingError();
    const { seed, maxEvals, timeLimitMs } = this.config.routing;
    const worker = this.workers.start({
      problem,
      seed,
      maxEvals,
      stopAt: steadyNow() + timeLimitMs,
    });
    let timer: NodeJS.Timeout | undefined;
    try {
      return await new Promise<PlanOutcome>((resolve, reject) => {
        this.refuseRunning = reject;
        const waitMs = timeLimitMs + ANSWER_GRACE_MS;
        timer = setTimeout(
          () =>
            reject(
              noPlan(
                'too_slow',
                new Error(`The routing worker gave no answer within ${waitMs} ms`),
              ),
            ),
          waitMs,
        );
        worker.on('message', resolve);
        worker.on('messageerror', reject);
        worker.on('error', (error: NodeJS.ErrnoException) =>
          reject(error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? noPlan('too_large', error) : error),
        );
        worker.on('exit', (code) =>
          reject(new Error(`The routing worker ended without an answer (code ${code})`)),
        );
      });
    } finally {
      clearTimeout(timer);
      this.refuseRunning = null;
      await worker.terminate();
    }
  }

  /** Shutdown: the running calculation is given up; its request gets the general error. */
  onModuleDestroy(): void {
    this.closing = true;
    this.refuseRunning?.(closingError());
  }
}
