// "Paket" (product-scope.md, "POS: selling goods"): a few items sold together at one price, set for
// the whole business, every setting kept so a sale is judged by the paket as it stood when it was
// made, and the pakets each sale applied with what each saved. Mirrors client migration 91.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE sales_paket_versions (
      id        uuid PRIMARY KEY,
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      paket_id  uuid NOT NULL,
      name      text NOT NULL,
      items     text NOT NULL,
      price     bigint NOT NULL,
      archived  integer NOT NULL,
      set_by    uuid NOT NULL,
      set_at    bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_paket_versions_paket ON sales_paket_versions (tenant_id, paket_id, set_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'sales_paket_versions');
  await sql`
    CREATE TABLE sales_sale_pakets (
      sale_id   uuid NOT NULL,
      tenant_id uuid NOT NULL REFERENCES tenants(id),
      store_id  uuid NOT NULL REFERENCES stores(id),
      position  integer NOT NULL,
      paket_id  uuid NOT NULL,
      name      text NOT NULL,
      count     integer NOT NULL,
      saving    bigint NOT NULL,
      PRIMARY KEY (sale_id, position)
    )
  `.execute(db);
  await secureTenantTable(db, 'sales_sale_pakets');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE sales_sale_pakets`.execute(db);
  await sql`DROP TABLE sales_paket_versions`.execute(db);
}
