// Batalkan penjualan (product-scope.md, "POS: selling goods"): who cancelled a sale, when and why.
// Its pieces go back to stock and what was paid waits in Kas to be given back. Mirrors client
// migration 79.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE sales_sales ADD COLUMN cancelled_by text`.execute(db);
  await sql`ALTER TABLE sales_sales ADD COLUMN cancelled_at bigint`.execute(db);
  await sql`ALTER TABLE sales_sales ADD COLUMN cancel_reason text`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE sales_sales DROP COLUMN cancel_reason`.execute(db);
  await sql`ALTER TABLE sales_sales DROP COLUMN cancelled_at`.execute(db);
  await sql`ALTER TABLE sales_sales DROP COLUMN cancelled_by`.execute(db);
}
