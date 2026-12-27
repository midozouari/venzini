import { type ErrorCode, type ErrorVariant, formatMessage } from '@venzini/contracts';

/** The optional parts of a VenziniError. */
export interface VenziniErrorOptions<C extends ErrorCode> {
  /** The request field at fault. */
  field?: string;
  details?: Record<string, unknown>;
  /** One of the code's other texts. */
  variant?: ErrorVariant<C>;
  /** The unexpected error behind it: logged with its stack, never sent to the client. */
  cause?: unknown;
}

/**
 * A domain error (SDD 6.2): services throw it with an SRS 14.2 code; the global exception filter
 * turns it into the error body of SDD 5.6.1 with the code's HTTP status and message.
 */
export class VenziniError<C extends ErrorCode = ErrorCode> extends Error {
  /** The user-facing text; a variant picks one of the code's other texts. */
  readonly text: string;
  readonly field: string | undefined;
  readonly details: Record<string, unknown> | undefined;

  constructor(
    readonly code: C,
    readonly params: Record<string, string | number> = {},
    { field, details, variant, cause }: VenziniErrorOptions<C> = {},
  ) {
    super(code, cause === undefined ? undefined : { cause });
    this.field = field;
    this.details = details;
    this.text = formatMessage(code, params, variant);
    this.name = 'VenziniError';
  }
}
