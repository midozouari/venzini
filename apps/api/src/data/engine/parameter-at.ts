// The parameter value in force at a given time (TBL-26, DE-22): parameters keep their history by
// valid_from, and the value in force is the one with the latest valid_from <= that time. Pure: no NestJS
// or Prisma import (NFR-12).

export interface ParameterRow {
  key: string;
  valid_from: Date;
  value: number;
  unit: string;
}

/** The value in force, with when it started, so a plan can record which value it used (SDD 5.10). */
export interface ParameterValue {
  key: string;
  available: true;
  value: number;
  unit: string;
  valid_from: string;
}

/** No value in force (unknown key, or a time before the first value): the caller decides, e.g. ERR-DATA-03. */
export interface ParameterUnavailable {
  key: string;
  available: false;
}

export type ParameterResult = ParameterValue | ParameterUnavailable;

/** Picks the row of `key` with the latest valid_from <= `at` from any list of rows. */
export function parameterAt(rows: ParameterRow[], key: string, at: Date): ParameterResult {
  let best: ParameterRow | undefined;
  for (const row of rows) {
    if (row.key !== key || row.valid_from.getTime() > at.getTime()) continue;
    if (!best || row.valid_from.getTime() > best.valid_from.getTime()) best = row;
  }
  return best
    ? {
        key,
        available: true,
        value: best.value,
        unit: best.unit,
        valid_from: best.valid_from.toISOString(),
      }
    : { key, available: false };
}
