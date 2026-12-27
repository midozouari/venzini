// The history calls of the API tests (P7 Build 4b): API-17 and API-18 as a role, and more entries in SQL.
import { DecisionEntry, DecisionList } from '@venzini/contracts';
import type { Client } from 'pg';
import { expect } from 'vitest';
import type { ApiSuite, Role } from './api-suite';
import { SAMPLE_ENTRY } from './route-cases';

export type Filters = Record<string, string | number>;

/** API-17 and API-18, the answer checked with the strict schemas of the contract. */
export function historyCalls(suite: Pick<ApiSuite, 'http' | 'loginAs'>) {
  const get = async (path: string, query: Filters = {}, role: Role = 'manager') =>
    suite
      .http()
      .get(`/api/v1/decisions${path}`)
      .query(query)
      .set('Cookie', await suite.loginAs(role));

  return {
    get,
    async list(query: Filters = {}, role: Role = 'manager'): Promise<DecisionList> {
      const res = await get('', query, role);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return DecisionList.parse(res.body);
    },
    async entry(id: string, role: Role = 'manager'): Promise<DecisionEntry> {
      const res = await get(`/${id}`, {}, role);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return DecisionEntry.parse(res.body);
    },
  };
}

/** Copies of the newest sample entry (ST004, rejected), each with its own ID and these columns. */
export async function addEntries(db: Client, rows: object[]): Promise<void> {
  await db.query(
    `INSERT INTO decision_log_entry
     SELECT (jsonb_populate_record(e, jsonb_build_object('entry_id', gen_random_uuid()) || r)).*
       FROM decision_log_entry e, jsonb_array_elements($2::jsonb) r WHERE e.entry_id = $1`,
    [SAMPLE_ENTRY, JSON.stringify(rows)],
  );
}
