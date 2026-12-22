// Carts emptied before they were paid, with what they held, for Kontrol staf. Mirrors client
// migration 117.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE sales_emptied_carts (
      id         uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      store_id   uuid NOT NULL REFERENCES stores(id),
      lines      text NOT NULL,
      total      bigint,
      emptied_by uuid NOT NULL,
      emptied_at bigint NOT NULL
    )
  `.execute(db);
  await sql`
    CREATE INDEX idx_sales_emptied_carts_store ON sales_emptied_carts (store_id, emptied_at)
  `.execute(db);
  await secureTenantTable(db, 'sales_emptied_carts');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE IF EXISTS sales_emptied_carts`.execute(db);
}
