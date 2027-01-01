// The technician's own percentage of the installation fee on "Beli + pasang sparepart" (owner
// decision 2027-01-01), set per store. Mirrors client migration 162.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE pay_store_install_rates (
      id                uuid PRIMARY KEY,
      tenant_id         uuid NOT NULL REFERENCES tenants(id),
      store_id          uuid NOT NULL REFERENCES stores(id),
      commission_tenths integer,
      set_by            uuid NOT NULL,
      set_at            bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_pay_store_install_rates_store ON pay_store_install_rates (store_id, set_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'pay_store_install_rates');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE pay_store_install_rates`.execute(db);
}
