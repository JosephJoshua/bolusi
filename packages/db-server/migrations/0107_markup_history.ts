// Every markup a Gudang set on a category, kept with the time it took effect (product-scope.md,
// "Gudang"), so a Kiriman is priced at the markup in force when it was sent, however late it
// arrives. Mirrors client migration 77. Filled now from the log: the server never re-folds.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE inventory_markup_history (
      id          uuid NOT NULL PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      category_id uuid NOT NULL,
      percent     integer,
      set_by      uuid NOT NULL,
      set_at      bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_inventory_markup_history_category ON inventory_markup_history (store_id, category_id, set_at)`.execute(
    db,
  );
  await sql`
    INSERT INTO inventory_markup_history (id, tenant_id, store_id, category_id, percent, set_by, set_at)
    SELECT o.id, o.tenant_id, o.store_id, o.entity_id, (o.payload->>'percent')::integer, o.user_id,
           o.timestamp_ms
      FROM operations o
     WHERE o.type = 'inventory.markup_set' AND o.store_id IS NOT NULL
  `.execute(db);
  await secureTenantTable(db, 'inventory_markup_history');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE inventory_markup_history`.execute(db);
}
