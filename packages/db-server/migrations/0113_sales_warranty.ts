// "Garansi" (product-scope.md, "POS: selling goods"): how long each item category's warranty lasts,
// every setting kept so a sale reads the days in force when it was made, and each faulty piece of a sale swapped for the same item under it. Mirrors client migration 81.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE sales_warranties (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      category_id uuid NOT NULL,
      days        integer NOT NULL,
      set_by      uuid NOT NULL,
      set_at      bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_warranties_category ON sales_warranties (tenant_id, category_id, set_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'sales_warranties');
  await sql`
    CREATE TABLE sales_warranty_claims (
      id         uuid PRIMARY KEY,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      store_id   uuid NOT NULL REFERENCES stores(id),
      sale_id    uuid NOT NULL,
      item_id    uuid NOT NULL,
      qty        integer NOT NULL,
      reason     text NOT NULL,
      claimed_by uuid NOT NULL,
      claimed_at bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_warranty_claims_sale ON sales_warranty_claims (sale_id)`.execute(
    db,
  );
  await secureTenantTable(db, 'sales_warranty_claims');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of ['sales_warranty_claims', 'sales_warranties']) {
    await sql`DROP TABLE ${sql.table(table)}`.execute(db);
  }
}
