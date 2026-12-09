// Held work is claimed before it is judged (routes/held-work.ts): a decision first moves the group's
// waiting rows to 'deciding' in one statement, so a second decision on the same group finds nothing
// to decide, and taking work in never logs ops whose rows another decision turned down.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE held_operations DROP CONSTRAINT held_operations_status_check`.execute(db);
  await sql`
    ALTER TABLE held_operations ADD CONSTRAINT held_operations_status_check
      CHECK (status IN ('waiting', 'deciding', 'accepted', 'declined', 'refused'))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    UPDATE held_operations
       SET status = 'waiting', decided_by = NULL, decided_at = NULL, reason = NULL
     WHERE status = 'deciding'
  `.execute(db);
  await sql`ALTER TABLE held_operations DROP CONSTRAINT held_operations_status_check`.execute(db);
  await sql`
    ALTER TABLE held_operations ADD CONSTRAINT held_operations_status_check
      CHECK (status IN ('waiting', 'accepted', 'declined', 'refused'))
  `.execute(db);
}
