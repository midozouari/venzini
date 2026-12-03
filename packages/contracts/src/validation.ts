// Turns a Zod validation failure into the SRS 14.2 validation error (SDD 5.6.1: "the error names the
// field"). Shared by the API's validation pipe; same rules as the MVP mock handlers (apps/web/src/mocks).
import type { z } from 'zod';

export interface ValidationFailure {
  code: 'ERR-VAL-01' | 'ERR-VAL-02';
  /** Blanks of the message: {field} and, for ERR-VAL-02, {rule}. */
  params: { field: string; rule?: string };
  /** Path of the field in the request, e.g. "stock[2].stock_l" (SDD 5.6.3). */
  field?: string;
}

/** "stock_l" -> "Stock", "fuel_type_id" -> "Fuel type ID". */
export function fieldLabel(key: string): string {
  const text = key.replace(/_l$/, '').replace(/_id$/, ' ID').replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** ["stock", 2, "stock_l"] -> "stock[2].stock_l" (SDD 5.6.3). */
export function fieldPath(path: readonly PropertyKey[]): string {
  return path.reduce<string>(
    (acc, p) => (typeof p === 'number' ? `${acc}[${p}]` : acc ? `${acc}.${String(p)}` : String(p)),
    '',
  );
}

/** A value that was not given: absent, or an empty text box (SRS 14.2 ERR-VAL-01). */
function isMissing(issue: z.core.$ZodIssue): boolean {
  return (
    (issue.code === 'invalid_type' && issue.message.includes('received undefined')) ||
    (issue.code === 'too_small' && issue.origin === 'string' && Number(issue.minimum) === 1)
  );
}

/** The first Zod issue becomes ERR-VAL-01 (missing value) or ERR-VAL-02 (rule broken). */
export function toValidationFailure(error: z.ZodError): ValidationFailure {
  const issue = error.issues[0];
  if (!issue) return { code: 'ERR-VAL-02', params: { field: 'Request', rule: 'is not valid' } };
  if (issue.code === 'unrecognized_keys') {
    const key = issue.keys[0] ?? '';
    return {
      code: 'ERR-VAL-02',
      params: { field: fieldLabel(key), rule: 'this field is not allowed' },
      field: fieldPath([...issue.path, key]),
    };
  }
  const last = [...issue.path].reverse().find((p) => typeof p === 'string');
  const name = fieldLabel(typeof last === 'string' ? last : 'Request');
  const field = issue.path.length ? fieldPath(issue.path) : undefined;
  const missing = isMissing(issue);
  const failure: ValidationFailure = missing
    ? { code: 'ERR-VAL-01', params: { field: name } }
    : { code: 'ERR-VAL-02', params: { field: name, rule: issue.message } };
  return field ? { ...failure, field } : failure;
}
