// A change flagged for reaching the server late (a return, a warranty claim or a clock stamped long
// before it arrived) keeps when its device had last synced before that push, so the owner sees how
// long it may have been offline. Mirrors client migration 94. Null for every other conflict.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE conflicts ADD COLUMN device_synced_at bigint`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE conflicts DROP COLUMN device_synced_at`.execute(db);
}
