// Bon on a sale (product-scope.md, "POS: selling goods"): what a named customer leaves owing when the
// sale is rung up, within their bon limit. The rest of it stays on the sale's money document, paid
// back from Kas like any debt. Mirrors client migration 76.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE sales_sales ADD COLUMN bon bigint NOT NULL DEFAULT 0`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE sales_sales DROP COLUMN bon`.execute(db);
}
