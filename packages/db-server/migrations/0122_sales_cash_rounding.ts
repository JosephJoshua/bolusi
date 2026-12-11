// "Pembulatan tunai" (product-scope.md, "POS: selling goods"): each store's step for rounding a sale
// paid all in cash, every setting kept so a sale is judged by the step in force when it was made,
// and what each sale was rounded by. Mirrors client migration 89.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE sales_cash_rounding (
      id        uuid PRIMARY KEY,
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      store_id  uuid NOT NULL REFERENCES stores(id),
      step      integer NOT NULL,
      set_by    uuid NOT NULL,
      set_at    bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_cash_rounding_store ON sales_cash_rounding (tenant_id, store_id, set_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'sales_cash_rounding');
  await sql`ALTER TABLE sales_sales ADD COLUMN rounding bigint NOT NULL DEFAULT 0`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE sales_sales DROP COLUMN rounding`.execute(db);
  await sql`DROP TABLE sales_cash_rounding`.execute(db);
}
