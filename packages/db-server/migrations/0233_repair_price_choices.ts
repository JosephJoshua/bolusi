// A price line that is one of a few the customer picks from. Mirrors client migration 156.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE repair_quote_lines ADD COLUMN choice_id uuid`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE repair_quote_lines DROP COLUMN choice_id`.execute(db);
}
