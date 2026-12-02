import type { ErrorCode } from '@venzini/contracts';

/**
 * A domain error (SDD 6.2): services throw it with an SRS 14.2 code; the global exception filter
 * turns it into the error body of SDD 5.6.1 with the code's HTTP status and message.
 */
export class VenziniError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly params: Record<string, string | number> = {},
    readonly field?: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(code);
    this.name = 'VenziniError';
  }
}
