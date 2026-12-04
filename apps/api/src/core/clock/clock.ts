import { Injectable } from '@nestjs/common';

/**
 * The time source of the API. Services ask the Clock instead of calling `new Date()`, so tests can set and
 * move time (lockout windows, session expiry). The real clock reads the system time.
 */
export abstract class Clock {
  abstract now(): Date;
}

@Injectable()
export class SystemClock extends Clock {
  now(): Date {
    return new Date();
  }
}
