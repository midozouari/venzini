// Error codes and user-facing messages: SRS 14.2, plus ERR-API-03 and ERR-AUTH-06 from SDD 5.6.7.
// Blanks in braces are filled by formatMessage; numbers are passed already formatted ("34,000").
// level is the SRS 14.2 log level (Critical is pino's "fatal", SDD 6.3). ERR-AUTH-06, ERR-API-03 and
// WARN-EDIT-01 have no level in SRS 14.2; theirs follow SRS 14.4 (security refusal: warn, user-fixable:
// info, data gap: warn). ERR-DATA-01 has no HTTP status in SRS 14.2; API-10 answers it with 422, like
// the data gap ERR-PLAN-02 (docs/sdd-deviations.md, P5-T4).

/** Log levels used by the error log (OBS-L2). */
export type ErrorLogLevel = 'info' | 'warn' | 'error' | 'fatal';

export const ERRORS = {
  'ERR-AUTH-01': { status: 401, level: 'info', message: 'Login or password is incorrect.' },
  'ERR-AUTH-02': {
    status: 401,
    level: 'info',
    message: 'This account is deactivated. Contact your system admin.',
  },
  'ERR-AUTH-03': {
    status: 401,
    level: 'warn',
    message: 'Too many attempts. Try again in {n} minutes.',
  },
  'ERR-AUTH-04': { status: 403, level: 'warn', message: "You don't have access to this page." },
  'ERR-AUTH-05': {
    status: 401,
    level: 'info',
    message: 'Your session has expired. Please log in again.',
  },
  'ERR-AUTH-06': {
    status: 403,
    level: 'warn',
    message: 'Request blocked for security reasons. Reload the page and try again.',
  },
  'ERR-VAL-01': { status: 400, level: 'info', message: '{field} is required.' },
  'ERR-VAL-02': { status: 400, level: 'info', message: '{field}: {rule}' },
  'ERR-VAL-03': { status: 400, level: 'info', message: 'This {item} already exists.' },
  'ERR-VAL-04': {
    status: 409,
    level: 'info',
    message: 'The plan for {day} is already decided. This data can no longer be changed.',
    // SM-01: no new plan once some deliveries are decided, so no approval is lost (P6-T5).
    variants: {
      partly_decided:
        "Some deliveries for {day} are already decided, so a new plan can't be generated.",
      // P7: approve all or reject all on a plan without any delivery.
      nothing_to_decide: 'This plan has no delivery to decide.',
    },
  },
  'ERR-VAL-05a': {
    status: 400,
    level: 'info',
    message: 'This quantity exceeds the space left on tanker {tanker}. Enter {max} L or less.',
  },
  'ERR-VAL-05b': {
    status: 400,
    level: 'info',
    message: "This quantity exceeds the free space in the station's tank. Enter {max} L or less.",
  },
  'ERR-VAL-05c': {
    status: 400,
    level: 'info',
    message: 'This quantity exceeds the {fuel} stock at {warehouse}. Enter {max} L or less.',
  },
  'ERR-VAL-07': {
    status: 400,
    level: 'info',
    message: "You can't deactivate your own admin account.",
  },
  'ERR-PLAN-01': {
    status: 422,
    level: 'warn',
    message: 'No plan can be made: {missing} for {day}.',
  },
  'ERR-PLAN-02': {
    status: 422,
    level: 'info',
    message: 'Resources for {day} are not uploaded yet.',
  },
  'ERR-PLAN-03': {
    status: 422,
    level: 'warn',
    message: 'No feasible plan with these quantities: {constraint}.',
    variants: {
      // P7: an edit whose second trip would break BR-23; no risk type exists for it.
      second_trip:
        "This change can't be made: the second trip of tanker {tanker} would return after 22:00.",
      // P7: the re-plan after a rejection (FR-82) is not possible; nothing was changed.
      rejection: 'The delivery was not rejected: no plan can be made without it ({constraint}).',
      // P7: a plan made before its inputs were kept.
      no_inputs: "This plan can't be edited. Make a new plan first.",
      // P8-T6: no answer in time, or more memory than a calculation may use. Never an ERR-SYS-01.
      too_slow:
        'The plan could not be calculated in time. Nothing was changed. Please try again in a moment.',
      too_large: 'This plan is too large to calculate. Nothing was changed.',
    },
  },
  'ERR-PLAN-04': {
    status: 409,
    level: 'warn',
    message:
      'Tanker {tanker} is overloaded: {load} L on a {capacity} L tanker. Remove {excess} L before approving.',
    // P7: the total fits, its split into compartments does not (BR-31); {excess} is "1,000 L of Diesel".
    variants: {
      compartments:
        'Tanker {tanker} is overloaded: its load does not fit its compartments. Remove {excess} before approving.',
    },
  },
  'ERR-DATA-01': { status: 422, level: 'warn', message: 'Data unavailable for {station}.' },
  'ERR-DATA-02': {
    status: null,
    level: 'warn',
    message: 'No distance data for {station}; it is left out of the plan.',
  },
  'ERR-DATA-03': {
    status: null,
    level: 'warn',
    message: 'Route cost not available: missing {missing}.',
  },
  'ERR-AI-02': {
    status: null,
    level: 'info',
    message: 'Low confidence: {input} is missing for this forecast.',
  },
  'ERR-AI-03': {
    status: null,
    level: 'info',
    message: 'Explanation shortened: some details are not available.',
  },
  'ERR-API-01': {
    status: 404,
    level: 'info',
    message: "We couldn't find this item. It may have been removed.",
  },
  'ERR-API-02': { status: 429, level: 'warn', message: 'Too many requests. Please wait a moment.' },
  'ERR-API-03': {
    status: 409,
    level: 'info',
    message: 'This plan changed since you opened it. Reload to see the latest version.',
  },
  'ERR-SYS-01': {
    status: 500,
    level: 'error',
    // SRS 14.2 wording, written for a failed plan edit (FR-57); the mocks and the e2e suite use it.
    message: "The change couldn't be calculated and was undone. Please try again.",
    // Unexpected crashes outside plan edits (SDD 6.2) use this generic text instead (decided in P1-T4;
    // differs from SRS 14.2, which has one message for ERR-SYS-01).
    variants: { unexpected: 'Something went wrong on our side. Please try again.' },
  },
  'ERR-SYS-02': {
    status: 500,
    level: 'fatal',
    message:
      'The plan failed a safety check and was not shown. Please try again or contact support.',
  },
  'ERR-SYS-03': {
    status: null,
    level: 'warn',
    message: 'Map background unavailable; routes are still shown.',
  },
  'ERR-SYS-04': {
    status: 500,
    level: 'fatal',
    message: "Your decision couldn't be saved. Nothing was changed. Please try again.",
  },
  'WARN-RES-01': {
    status: null,
    level: 'info',
    message:
      'Tanker {tanker} has not returned from trip {trip}. Check before marking it available.',
  },
  'WARN-EDIT-01': {
    status: 422,
    level: 'info',
    message:
      'This tanker loads at another warehouse. Stations can only move between tankers of {warehouse}.',
  },
} as const satisfies Record<
  string,
  {
    status: number | null;
    level: ErrorLogLevel;
    message: string;
    variants?: Record<string, string>;
  }
>;

export type ErrorCode = keyof typeof ERRORS;

/** Named alternative texts of a code, e.g. 'unexpected' for ERR-SYS-01. */
export type ErrorVariant<C extends ErrorCode> = (typeof ERRORS)[C] extends {
  variants: infer V;
}
  ? keyof V & string
  : never;

/**
 * Fills the blanks of an error message. Unknown blanks are left as they are.
 * A variant picks one of the code's alternative texts; without it, the default text is used.
 */
export function formatMessage<C extends ErrorCode>(
  code: C,
  params: Record<string, string | number> = {},
  variant?: ErrorVariant<C>,
): string {
  const entry: { message: string; variants?: Record<string, string> } = ERRORS[code];
  const template = (variant && entry.variants?.[variant]) || entry.message;
  return template.replace(/\{(\w+)\}/g, (blank, name: string) =>
    name in params ? String(params[name]) : blank,
  );
}
