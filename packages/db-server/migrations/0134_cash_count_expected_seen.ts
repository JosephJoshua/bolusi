// What a cash count was checked against on its device. Mirrors client migration 100.
//
// A change made elsewhere before a count and synced after it moves the count's difference; the
// counter only ever saw the drawer as their device had it, so a check is open only if it was off
// there too.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_entries ADD COLUMN expected_seen bigint`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_entries DROP COLUMN expected_seen`.execute(db);
}
