// When a record entered late was written down (product-scope.md, "A date on late records"):
// `created_at` is then the day the money moved. Mirrors client migration 141.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_entries ADD COLUMN recorded_at bigint`.execute(db);
  await sql`ALTER TABLE money_owner_entries ADD COLUMN recorded_at bigint`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_owner_entries DROP COLUMN recorded_at`.execute(db);
  await sql`ALTER TABLE money_entries DROP COLUMN recorded_at`.execute(db);
}
