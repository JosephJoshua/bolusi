// A cart being paid by QR before it is rung up (product-scope.md, "POS: selling goods"): the
// server takes a QR payment for a sale only once it knows the sale. Mirrors client migration 68.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE sales_checkouts (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      sale_number text NOT NULL,
      total       bigint NOT NULL,
      opened_by   uuid NOT NULL,
      opened_at   bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_checkouts_number ON sales_checkouts (store_id, sale_number)`.execute(
    db,
  );
  await secureTenantTable(db, 'sales_checkouts');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE sales_checkouts`.execute(db);
}
