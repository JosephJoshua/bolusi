// Each part's minimum stock per store (product-scope.md, "Beranda: the owner view"). Mirrors client
// migration 59.
//
// Only the owner's own numbers are rows; a part without one uses the minimum suggested from the
// store's last 30 days of use, counted when read. Setting one is `inventory.manage_items`.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE inventory_minimums (
      store_id   uuid NOT NULL REFERENCES stores(id),
      item_id    uuid NOT NULL,
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      minimum    integer NOT NULL,
      updated_by uuid NOT NULL,
      updated_at bigint NOT NULL,
      PRIMARY KEY (store_id, item_id)
    )
  `.execute(db);
  await secureTenantTable(db, 'inventory_minimums');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE inventory_minimums`.execute(db);
}
