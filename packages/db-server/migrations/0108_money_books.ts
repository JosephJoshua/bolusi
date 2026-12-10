// Guided bookkeeping entries in the owners' book (product-scope.md, "Laporan and Pembukuan"):
// equipment with its months of use, loans and their payments, and a bank account's balance when
// Bolusi started. Mirrors client migration 78.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_owner_entries ADD COLUMN name text`.execute(db);
  await sql`ALTER TABLE money_owner_entries ADD COLUMN life_months integer`.execute(db);
  await sql`ALTER TABLE money_owner_entries ADD COLUMN interest bigint`.execute(db);
  await sql`ALTER TABLE money_owner_entries ADD COLUMN loan_id uuid`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE money_owner_entries DROP COLUMN loan_id`.execute(db);
  await sql`ALTER TABLE money_owner_entries DROP COLUMN interest`.execute(db);
  await sql`ALTER TABLE money_owner_entries DROP COLUMN life_months`.execute(db);
  await sql`ALTER TABLE money_owner_entries DROP COLUMN name`.execute(db);
}
