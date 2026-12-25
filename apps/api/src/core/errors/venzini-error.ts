import { type ErrorCode, type ErrorVariant, formatMessage } from '@venzini/contracts';

/**
 * A domain error (SDD 6.2): services throw it with an SRS 14.2 code; the global exception filter
 * turns it into the error body of SDD 5.6.1 with the code's HTTP status and message.
 */
export class VenziniError<C extends ErrorCode = ErrorCode> extends Error {
  /** The user-facing text; a variant picks one of the code's other texts. */
  readonly text: string;

  constructor(
    readonly code: C,
    readonly params: Record<string, string | number> = {},
    readonly field?: string,
    readonly details?: Record<string, unknown>,
    variant?: ErrorVariant<C>,
  ) {
    super(code);
    this.text = formatMessage(code, params, variant);
    this.name = 'VenziniError';
  }
}
