// The server's wrong-guess counters (apps/server identity/rate-limits.ts): failed logins, PIN and
// approval-PIN checks, and the other identity limits, kept here so a restart hands out no fresh
// guesses. Counters only, keyed by a hash of what they count (an account name, a person on a
// device, an address), so no tenant row and nothing readable: global like `permissions`, no RLS.
import { sql, type Kysely } from 'kysely';

import { grantToApp, ownTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE guess_windows (
      kind       text   NOT NULL,   -- what is counted: 'login-fail', 'approval-pin-fail', ...
      key_hash   text   NOT NULL,   -- sha256 hex of the whole key
      count      integer NOT NULL,
      started_at bigint NOT NULL,   -- ms epoch the window opened
      window_ms  bigint NOT NULL,
      PRIMARY KEY (kind, key_hash)
    )
  `.execute(db);
  await sql`CREATE INDEX idx_guess_windows_ends ON guess_windows ((started_at + window_ms))`.execute(
    db,
  );
  await ownTable(db, 'guess_windows');
  await grantToApp(db, 'guess_windows', 'crud');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE guess_windows`.execute(db);
}
