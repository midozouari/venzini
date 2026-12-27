import { Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type { Violation } from './engine/validator/violation';

/** The planning line OBS-L5 (SDD 6.3): what a plan was made from and how it went; no user data. */
export interface PlanningLine {
  /** Null when the plan was withheld (ERR-SYS-02). */
  plan_id: string | null;
  delivery_day: string;
  resource_version_id: string;
  data_version: string;
  model_versions: Record<string, string>;
  /** Milliseconds of the calculation alone. */
  runtime_ms: number;
  routes: number;
  unserved_count: number;
  time_limited: boolean;
}

@Injectable()
export class PlanLog {
  constructor(private readonly logger: PinoLogger) {
    logger.setContext('Planning');
  }

  stored(line: PlanningLine): void {
    this.logger.info({ log: 'OBS-L5', ...line, validator: 'passed' }, 'plan generated');
  }

  /** ERR-SYS-01 for an edit that fails the check of the PlanValidator: nothing was stored (FR-57). */
  editWithheld(edit: { plan_id: string; kind: string }, violations: readonly Violation[]): void {
    this.logger.error(
      { log: 'OBS-L5', ...edit, validator: 'failed', violations },
      'plan edit undone: its risks do not match its broken rules',
    );
  }

  /** ERR-SYS-02: the broken rules go to the log only, never to the client. */
  withheld(line: PlanningLine, violations: readonly Violation[]): void {
    this.logger.fatal(
      { log: 'OBS-L5', ...line, validator: 'failed', violations },
      'plan withheld: it breaks a hard rule',
    );
  }
}
