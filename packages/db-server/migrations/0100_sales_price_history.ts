// Every sell price set, kept with the time it took effect (product-scope.md, "POS: selling goods"),
// so a sale is judged at the prices in force when it was made, however late it arrives. Mirrors
// client migration 71. Filled now from the log: the server never re-folds.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE sales_price_history (
      id          uuid NOT NULL,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      item_id     uuid NOT NULL,
      category_id uuid NOT NULL,
      price       bigint,
      set_by      uuid NOT NULL,
      set_at      bigint NOT NULL,
      PRIMARY KEY (id, category_id)
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_price_history_item ON sales_price_history (tenant_id, item_id, set_at)`.execute(
    db,
  );
  await sql`
    INSERT INTO sales_price_history (id, tenant_id, item_id, category_id, price, set_by, set_at)
    SELECT o.id, o.tenant_id, o.entity_id, (p->>'categoryId')::uuid, (p->>'price')::bigint,
           o.user_id, o.timestamp_ms
      FROM operations o, jsonb_array_elements(o.payload->'prices') AS p
     WHERE o.type = 'sales.prices_set'
  `.execute(db);
  await secureTenantTable(db, 'sales_price_history');

  await sql`
    CREATE TABLE sales_store_price_history (
      id          uuid NOT NULL,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      store_id    uuid NOT NULL REFERENCES stores(id),
      item_id     uuid NOT NULL,
      category_id uuid NOT NULL,
      price       bigint,
      set_by      uuid NOT NULL,
      set_at      bigint NOT NULL,
      PRIMARY KEY (id, item_id, category_id)
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_store_price_history_item ON sales_store_price_history (store_id, item_id, set_at)`.execute(
    db,
  );
  // As the applier: a store's prices are kept only under that store's own entity.
  await sql`
    INSERT INTO sales_store_price_history
      (id, tenant_id, store_id, item_id, category_id, price, set_by, set_at)
    SELECT o.id, o.tenant_id, o.store_id, (p->>'itemId')::uuid, (p->>'categoryId')::uuid,
           (p->>'price')::bigint, o.user_id, o.timestamp_ms
      FROM operations o, jsonb_array_elements(o.payload->'prices') AS p
     WHERE o.type = 'sales.store_prices_set' AND o.entity_id = o.store_id
  `.execute(db);
  await secureTenantTable(db, 'sales_store_price_history');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE sales_store_price_history`.execute(db);
  await sql`DROP TABLE sales_price_history`.execute(db);
}
