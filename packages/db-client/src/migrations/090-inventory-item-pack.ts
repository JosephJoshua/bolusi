// Client migration 90 — "Satuan beli": a part's supplier pack (`inventory`) and the pack each
// supplier order and bill line was written in, size 1 = pieces (`purchasing`). Mirrors server migration 0123.
import type { ClientMigration } from './types.js';

export const inventoryItemPackMigration: ClientMigration = {
  version: 90,
  name: 'inventory_item_pack',
  statements: [
    `ALTER TABLE inventory_items ADD COLUMN pack_name TEXT`,
    `ALTER TABLE inventory_items ADD COLUMN pack_size INTEGER`,
    `ALTER TABLE purchasing_order_lines ADD COLUMN pack_name TEXT`,
    `ALTER TABLE purchasing_order_lines ADD COLUMN pack_size INTEGER`,
    `ALTER TABLE purchasing_bill_lines ADD COLUMN pack_name TEXT`,
    `ALTER TABLE purchasing_bill_lines ADD COLUMN pack_size INTEGER NOT NULL DEFAULT 1`,
  ],
};
