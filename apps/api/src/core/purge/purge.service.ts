import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { PrismaService } from '../prisma/prisma.service';

/** When the purge runs: the wait after the start, then the wait between two purges, in ms. */
export interface PurgeTimes {
  first: number;
  next: number;
}
export const PURGE_TIMES = Symbol('PURGE_TIMES');
/** One minute after the start, so the first requests come first; then every day. */
export const DAILY: PurgeTimes = { first: 60_000, next: 24 * 60 * 60_000 };

/** How many rows of each kind went. */
export interface Purged {
  plans: number;
  forecasts: number;
  sessions: number;
  login_attempts: number;
}

/**
 * The daily purge job (SDD 5.5.5). What is old, and what is never deleted, is decided by the database function
 * purge_old_rows() alone (migration 20261229090000): the API's role can't delete these rows itself.
 */
@Injectable()
export class PurgeService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: PinoLogger,
    @Inject(PURGE_TIMES) private readonly times: PurgeTimes,
  ) {
    logger.setContext('Purge');
  }

  /** Only sets a timer: the start of the API never waits for the purge. */
  onApplicationBootstrap(): void {
    this.plan(this.times.first);
  }

  /** Ends after the call to the database that is running, before PrismaService disconnects. */
  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }

  /** The next purge is planned when this one is over, so two never run together. */
  private plan(wait: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.running = this.purge().then(() => this.plan(this.times.next));
    }, wait);
  }

  /** Removes the old rows, some at a time. Never throws: a failure is logged, and the next purge tries again. */
  async purge(): Promise<void> {
    const total: Purged = { plans: 0, forecasts: 0, sessions: 0, login_attempts: 0 };
    const start = performance.now();
    const line = () => ({ ...total, runtime_ms: Math.round(performance.now() - start) });
    try {
      while (!this.stopped) {
        const [gone] = await this.prisma.$queryRaw<Purged[]>`SELECT * FROM purge_old_rows()`;
        if (!gone) {
          this.logger.info(line(), 'daily purge stopped: another one is running');
          return;
        }
        for (const kind of Object.keys(total) as (keyof Purged)[]) total[kind] += gone[kind];
        if (Object.values(gone).every((n) => n === 0)) break;
      }
      this.logger.info(line(), 'daily purge done');
    } catch (error) {
      this.logger.error({ err: error, ...line() }, 'daily purge failed, the next one tries again');
    }
  }
}
