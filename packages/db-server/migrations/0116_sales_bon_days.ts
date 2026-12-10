// How long a price category's bon may stay unpaid before it is overdue (product-scope.md, "POS:
// selling goods"): 30 days unless the owner sets another. Mirrors client migration 84.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE sales_price_categories ADD COLUMN bon_days integer NOT NULL DEFAULT 30`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE sales_price_categories DROP COLUMN bon_days`.execute(db);
}
