// Whether a cash count opened the drawer, closed it or handed it to the next cashier. Mirrors
// client migration 155. A count from before it closed the drawer, and holds none.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_entries ADD COLUMN count_shift text`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_entries DROP COLUMN count_shift`.execute(db);
}
