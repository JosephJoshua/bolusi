// "Mulai pakai Bolusi" (switch-over kit): what each customer owed on bon before the store started
// with Bolusi, and when it is due. Its money is a charge to the opening balance on the document
// `sales.opening_bon`. Mirrors client migration 97.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE sales_opening_bons (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      customer_id uuid NOT NULL,
      amount      bigint NOT NULL,
      due_on      bigint NOT NULL,
      note        text,
      recorded_by uuid NOT NULL,
      recorded_at bigint NOT NULL,
      voided_by   uuid,
      voided_at   bigint,
      void_reason text
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_opening_bons_customer ON sales_opening_bons (tenant_id, store_id, customer_id)`.execute(
    db,
  );
  await secureTenantTable(db, 'sales_opening_bons');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE sales_opening_bons`.execute(db);
}
