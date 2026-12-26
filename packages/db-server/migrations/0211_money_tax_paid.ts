// The month a PPh final payment in the owners' book is for (product-scope.md, "Laporan and
// Pembukuan"), once for each month of the business. Mirrors client migration 143.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_owner_entries ADD COLUMN tax_month text`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_owner_entries DROP COLUMN tax_month`.execute(db);
}
