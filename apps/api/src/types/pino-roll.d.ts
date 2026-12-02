// pino-roll 4 ships no type declarations; this covers the options the API uses (logging.module.ts).
declare module 'pino-roll' {
  import type { DestinationStream } from 'pino';

  interface PinoRollOptions {
    /** Path of the log file without date, number or extension. */
    file: string;
    frequency?: 'daily' | 'hourly' | number;
    size?: string | number;
    extension?: string;
    dateFormat?: string;
    symlink?: boolean;
    mkdir?: boolean;
    limit?: { count?: number; removeOtherLogFiles?: boolean };
    /** Passed on to sonic-boom: write each line before continuing (no loss at process exit). */
    sync?: boolean;
  }

  function pinoRoll(options: PinoRollOptions): Promise<DestinationStream>;
  export = pinoRoll;
}
