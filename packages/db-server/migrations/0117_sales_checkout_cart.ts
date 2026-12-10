// A cart opened for a QR payment keeps its customer, goods and discount (Joseph 2026-12-10, a paid cart
// not rung up), so another device of the store can ring it up as it was. Mirrors client migration 85.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE sales_checkouts ADD COLUMN customer_id uuid`.execute(db);
  await sql`ALTER TABLE sales_checkouts ADD COLUMN cart_json text`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE sales_checkouts DROP COLUMN cart_json`.execute(db);
  await sql`ALTER TABLE sales_checkouts DROP COLUMN customer_id`.execute(db);
}
