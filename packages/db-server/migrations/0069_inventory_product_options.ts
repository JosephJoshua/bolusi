// Products with options (product-scope.md, "POS: selling goods"): each option of a product (a
// softcase's colour) is an item with its own stock, and the options of one product share
// `product_id`. Null for an item that is a product on its own.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE inventory_items ADD COLUMN product_id uuid`.execute(db);
  await sql`
    CREATE INDEX idx_inventory_items_product ON inventory_items (tenant_id, product_id)
      WHERE product_id IS NOT NULL
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX idx_inventory_items_product`.execute(db);
  await sql`ALTER TABLE inventory_items DROP COLUMN product_id`.execute(db);
}
