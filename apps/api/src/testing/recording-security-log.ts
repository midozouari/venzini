import {
  safeFields,
  type SecurityEvent,
  type SecurityFields,
  type SecurityLevel,
  SecurityLog,
} from '../core/security/security-log';

/** One security event as written (after the field filter). */
export interface RecordedEvent {
  level: SecurityLevel;
  event: SecurityEvent;
  fields: Record<string, unknown>;
}

/** Test SecurityLog: keeps the events in memory instead of writing log lines (unit tests only). */
export class RecordingSecurityLog extends SecurityLog {
  readonly events: RecordedEvent[] = [];

  constructor() {
    super({ setContext: () => undefined } as never);
  }

  override write(level: SecurityLevel, event: SecurityEvent, fields: SecurityFields = {}): void {
    this.events.push({ level, event, fields: safeFields(fields) });
  }

  /** The names of the events written so far, in order. */
  get names(): SecurityEvent[] {
    return this.events.map((e) => e.event);
  }
}
