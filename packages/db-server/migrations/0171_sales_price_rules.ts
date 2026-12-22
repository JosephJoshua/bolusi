// What a price category pays under Umum's price, by item category (product-scope.md, "POS: selling
// goods"), every setting kept with the time it took effect; and the category an item was filed under
// by each write of its details, so a sale is judged at the rule in force when it was made. Mirrors
// client migration 116.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE sales_price_rules (
      id               uuid NOT NULL,
      tenant_id        uuid NOT NULL REFERENCES tenants(id),
      item_category_id uuid NOT NULL,
      category_id      uuid NOT NULL,
      percent          integer,
      set_by           uuid NOT NULL,
      set_at           bigint NOT NULL,
      PRIMARY KEY (id, category_id)
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_price_rules_tenant ON sales_price_rules (tenant_id, set_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'sales_price_rules');

  await sql`
    CREATE TABLE inventory_item_categories (
      id          uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      item_id     uuid NOT NULL,
      category_id uuid,
      set_at      bigint NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX idx_inventory_item_categories_item ON inventory_item_categories (tenant_id, item_id, set_at)`.execute(
    db,
  );
  // Filled from the log: the server never re-folds.
  await sql`
    INSERT INTO inventory_item_categories (id, tenant_id, item_id, category_id, set_at)
    SELECT o.id, o.tenant_id, o.entity_id, (o.payload->>'categoryId')::uuid, o.timestamp_ms
      FROM operations o
     WHERE o.type IN ('inventory.item_added', 'inventory.item_edited')
  `.execute(db);
  await secureTenantTable(db, 'inventory_item_categories');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of ['inventory_item_categories', 'sales_price_rules']) {
    await sql`DROP TABLE ${sql.table(table)}`.execute(db);
  }
}
