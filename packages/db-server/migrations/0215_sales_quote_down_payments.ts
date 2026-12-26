// "Terima DP": which payments on a buyer's deposit ("Titipan") were left for which quote. Mirrors
// client migration 146.
// And on a swap ("Tukar barang"), which pieces were replaced by the same product, so their paket
// stays, and what of its saving the new sale takes off itself.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE sales_quote_down_payments (
      entry_id  uuid PRIMARY KEY,
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      store_id  uuid NOT NULL REFERENCES stores(id),
      quote_id  uuid NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_quote_down_payments_quote ON sales_quote_down_payments (tenant_id, quote_id)`.execute(
    db,
  );
  await secureTenantTable(db, 'sales_quote_down_payments');
  await sql`ALTER TABLE sales_returns ADD COLUMN kept text`.execute(db);
  await sql`ALTER TABLE sales_returns ADD COLUMN swap_saving text`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE sales_returns DROP COLUMN swap_saving`.execute(db);
  await sql`ALTER TABLE sales_returns DROP COLUMN kept`.execute(db);
  await sql`DROP TABLE sales_quote_down_payments`.execute(db);
}
