// The store's own closing text on its sale receipts, beside the rest of what its papers print; null
// prints the app's thanks. Mirrors client migration 116.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE repair_store_print_settings ADD COLUMN receipt_note text`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE repair_store_print_settings DROP COLUMN receipt_note`.execute(db);
}
