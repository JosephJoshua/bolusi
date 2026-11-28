// Kas cash-out controls. Mirrors client migration 44.
//
// A drawer's cash-out limit: the most one cash-out for the owner or a store cost may take from it
// without a store owner; null for the default every drawer starts with. A store cost's receipt
// photo, as its mediaRef JSON.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_accounts ADD COLUMN cash_out_limit bigint`.execute(db);
  await sql`ALTER TABLE money_entries ADD COLUMN receipt_json text`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_entries DROP COLUMN receipt_json`.execute(db);
  await sql`ALTER TABLE money_accounts DROP COLUMN cash_out_limit`.execute(db);
}
