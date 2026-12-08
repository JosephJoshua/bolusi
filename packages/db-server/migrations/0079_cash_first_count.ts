// A blind cash count's first figure. Mirrors client migration 60.
//
// A counter who counts blind checks their figure against the drawer and, when it is off, may count
// once more; the first checked figure is kept with the count, so the owner sees both.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_entries ADD COLUMN first_counted bigint`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_entries DROP COLUMN first_counted`.execute(db);
}
