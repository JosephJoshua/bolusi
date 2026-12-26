// The bank account behind a transfer method, as JSON: bank, number and holder. Customers' bills and
// invoices name it (owner decision 2026-12-26). Null for one not filled in and for every other kind.
// Mirrors client migration 145.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_accounts ADD COLUMN bank_json text`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_accounts DROP COLUMN bank_json`.execute(db);
}
