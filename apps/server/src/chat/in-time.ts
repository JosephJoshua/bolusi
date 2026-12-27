// A search among many messages may take long: it is given up after a while, on its own.
import type { TenantDb } from '@bolusi/db-server';
import { sql } from 'kysely';

/** A search running longer is given up. */
const SEARCH_MS = 5_000;
/** PostgreSQL's code for a statement stopped by its time limit. */
const TIMED_OUT = '57014';

/** The search took too long: fewer words, days or one chat would do. */
export class SearchTooLong extends Error {}

/** Runs a read that may take long; past its time only the read is undone, not the transaction. */
export async function inTime<T>(db: TenantDb, read: () => Promise<T>): Promise<T> {
  const { before } = await sql<{
    before: string;
  }>`SELECT current_setting('statement_timeout') AS before`
    .execute(db)
    .then(({ rows }) => rows[0]!);
  await sql`SAVEPOINT chat_search`.execute(db);
  await sql`SELECT set_config('statement_timeout', ${String(SEARCH_MS)}, true)`.execute(db);
  try {
    const value = await read();
    await sql`SELECT set_config('statement_timeout', ${before}, true)`.execute(db);
    await sql`RELEASE SAVEPOINT chat_search`.execute(db);
    return value;
  } catch (error) {
    await sql`ROLLBACK TO SAVEPOINT chat_search`.execute(db);
    if ((error as { code?: unknown }).code === TIMED_OUT) throw new SearchTooLong();
    throw error;
  }
}
