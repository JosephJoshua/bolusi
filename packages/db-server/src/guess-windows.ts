// The server's wrong-guess counters (migration 0135): fixed-window counts that outlive a restart.
// Global, like the phone catalog: the table holds hashed keys and counts, no tenant rows, so these
// are fixed statements on a pool of their own, never a handle. Their own pool because callers count
// a guess while holding a tenant transaction: on the shared pool, enough of those waiting for a
// second connection would wait forever.
import { createHash } from 'node:crypto';

import { Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';

export interface GuessWindow {
  /** Hits in the window, this one included. */
  readonly count: number;
  /** ms epoch the window opened. */
  readonly startedAt: number;
}

export interface GuessWindowStore {
  /** Counts one hit on `key`, opening a new window when the last one ended; atomic per key. */
  hit(key: string, windowMs: number, nowMs: number): Promise<GuessWindow>;
  /** Takes back one hit on `key` while its window is open. */
  refund(key: string, nowMs: number): Promise<void>;
  /** Drops windows that ended before `nowMs`. */
  sweep(nowMs: number): Promise<void>;
  close(): Promise<void>;
}

/** The kind of a key (`login-fail`, `login-ip`, ...): kept readable; the rest only as a hash. */
function split(key: string): { kind: string; keyHash: string } {
  const colon = key.indexOf(':');
  return {
    kind: colon < 0 ? '' : key.slice(0, colon),
    keyHash: createHash('sha256').update(key).digest('hex'),
  };
}

/** A store on `DATABASE_URL`, with a small pool of its own. */
export function createGuessWindowStore(options: { readonly maxConnections?: number } = {}) {
  const connectionString = process.env['DATABASE_URL'];
  if (connectionString === undefined || connectionString === '') {
    throw new Error('DATABASE_URL is not set — @bolusi/db-server cannot open a connection');
  }
  return guessWindowStoreOn(
    new Kysely<unknown>({
      dialect: new PostgresDialect({
        pool: new pg.Pool({ connectionString, max: options.maxConnections ?? 3 }),
      }),
    }),
  );
}

/** The same store on a handle the caller opened (tests, the migration lane). */
export function guessWindowStoreOn(db: Kysely<unknown>): GuessWindowStore {
  return {
    async hit(key, windowMs, nowMs) {
      const { kind, keyHash } = split(key);
      const now = String(nowMs);
      const { rows } = await sql<{ count: number; startedAt: string }>`
        INSERT INTO guess_windows (kind, key_hash, count, started_at, window_ms)
        VALUES (${kind}, ${keyHash}, 1, ${now}, ${String(windowMs)})
        ON CONFLICT (kind, key_hash) DO UPDATE SET
          count = CASE WHEN ${now}::bigint - guess_windows.started_at >= guess_windows.window_ms
                       THEN 1 ELSE guess_windows.count + 1 END,
          started_at = CASE WHEN ${now}::bigint - guess_windows.started_at >= guess_windows.window_ms
                            THEN ${now}::bigint ELSE guess_windows.started_at END,
          window_ms = EXCLUDED.window_ms
        RETURNING count, started_at AS "startedAt"
      `.execute(db);
      const row = rows[0]!;
      return { count: Number(row.count), startedAt: Number(row.startedAt) };
    },
    async refund(key, nowMs) {
      const { kind, keyHash } = split(key);
      await sql`
        UPDATE guess_windows SET count = GREATEST(count - 1, 0)
        WHERE kind = ${kind} AND key_hash = ${keyHash}
          AND ${String(nowMs)}::bigint - started_at < window_ms
      `.execute(db);
    },
    async sweep(nowMs) {
      await sql`DELETE FROM guess_windows WHERE started_at + window_ms <= ${String(nowMs)}::bigint`.execute(
        db,
      );
    },
    close: () => db.destroy(),
  };
}
