import { Clock } from '../core/clock/clock';

/** Test clock: stays at a set time until moved (unit and API tests only; not in the build). */
export class FixedClock extends Clock {
  private current: Date;

  constructor(start: Date | string) {
    super();
    this.current = new Date(start);
  }

  now(): Date {
    return new Date(this.current);
  }

  set(at: Date | string): void {
    this.current = new Date(at);
  }

  /** Moves the clock forward by minutes and seconds, e.g. advance(14, 59). */
  advance(minutes: number, seconds = 0): void {
    this.current = new Date(this.current.getTime() + (minutes * 60 + seconds) * 1000);
  }
}
