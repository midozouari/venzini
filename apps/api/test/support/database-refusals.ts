// What the database itself refuses (SDD 5.5.4), for the tests of the tables.
import type { Client, DatabaseError } from 'pg';

export function refusalsOf(db: () => Client) {
  /** Runs SQL and returns the PostgreSQL error it raised (fails the test if it raised none). */
  async function rejection(sql: string, params: unknown[] = []): Promise<DatabaseError> {
    try {
      await db().query(sql, params);
    } catch (error) {
      return error as DatabaseError;
    }
    throw new Error(`Expected the database to refuse: ${sql}`);
  }

  /** Runs statements in one transaction and returns the error raised at COMMIT (deferred checks). */
  async function commitRejection(statements: string[]): Promise<DatabaseError> {
    await db().query('BEGIN');
    try {
      for (const sql of statements) await db().query(sql);
    } catch (error) {
      await db().query('ROLLBACK');
      throw error;
    }
    return rejection('COMMIT');
  }

  return { rejection, commitRejection };
}
