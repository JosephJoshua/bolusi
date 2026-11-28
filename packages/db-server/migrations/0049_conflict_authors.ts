// Who made the changes a conflict is about, so none of them marks it checked (platform rules.ts).
// Mirrors client migration 43. Null on a conflict detected before the server named them.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE conflicts ADD COLUMN authors_json text`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE conflicts DROP COLUMN authors_json`.execute(db);
}
