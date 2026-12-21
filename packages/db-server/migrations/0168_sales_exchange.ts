// "Tukar barang" (product-scope.md, "POS: selling goods"): the sale of the goods taken instead of a
// return's pieces, whose value paid it. Mirrors client migration 114.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE sales_returns ADD COLUMN exchange_sale_id uuid`.execute(db);
  await sql`CREATE INDEX idx_sales_returns_exchange ON sales_returns (exchange_sale_id)`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE sales_returns DROP COLUMN exchange_sale_id`.execute(db);
}
