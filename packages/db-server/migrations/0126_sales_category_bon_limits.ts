// Every category bon limit a list save set, kept with the time it took effect (`sales`), so a sale
// on bon is judged by the limit the selling phone knew, however late it arrives. Mirrors client
// migration 93. Filled now from the log: the server never re-folds.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE sales_category_bon_limits (
      id          uuid NOT NULL,
      tenant_id   uuid NOT NULL REFERENCES tenants(id),
      category_id uuid NOT NULL,
      bon_limit   bigint NOT NULL,
      set_by      uuid NOT NULL,
      set_at      bigint NOT NULL,
      PRIMARY KEY (id, category_id)
    )
  `.execute(db);
  await sql`CREATE INDEX idx_sales_category_bon_limits ON sales_category_bon_limits (tenant_id, category_id, set_at)`.execute(
    db,
  );
  // As the applier: Umum under the business's id, then each other category listed.
  await sql`
    INSERT INTO sales_category_bon_limits (id, tenant_id, category_id, bon_limit, set_by, set_at)
    SELECT o.id, o.tenant_id, o.tenant_id, (o.payload->'umum'->>'bonLimit')::bigint, o.user_id,
           o.timestamp_ms
      FROM operations o
     WHERE o.type = 'sales.price_categories_set'
    UNION ALL
    SELECT o.id, o.tenant_id, (c->>'id')::uuid, (c->>'bonLimit')::bigint, o.user_id, o.timestamp_ms
      FROM operations o, jsonb_array_elements(o.payload->'others') AS c
     WHERE o.type = 'sales.price_categories_set'
  `.execute(db);
  await secureTenantTable(db, 'sales_category_bon_limits');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE sales_category_bon_limits`.execute(db);
}
