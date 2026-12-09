// Commission on sales (owner decision 2026-12-09): an optional store setting, off by default, with
// the servisan commission's rules. Mirrors client migration 72.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE pay_store_sales_rates (
      id                 uuid PRIMARY KEY,
      tenant_id          uuid NOT NULL REFERENCES tenants(id),
      store_id           uuid NOT NULL REFERENCES stores(id),
      commission_percent integer,
      set_by             uuid NOT NULL,
      set_at             bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_pay_store_sales_rates_store ON pay_store_sales_rates (store_id, set_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'pay_store_sales_rates');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE pay_store_sales_rates`.execute(db);
}
