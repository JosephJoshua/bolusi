// Client migration 55 — products with options: the options of one product share `product_id`
// (`inventory`).
//
// Mirrors server migration 0069.
import type { ClientMigration } from './types.js';

export const inventoryProductOptionsMigration: ClientMigration = {
  version: 55,
  name: 'inventory_product_options',
  statements: [
    `ALTER TABLE inventory_items ADD COLUMN product_id TEXT`,
    `CREATE INDEX idx_inventory_items_product ON inventory_items (tenant_id, product_id) WHERE product_id IS NOT NULL`,
  ],
};
