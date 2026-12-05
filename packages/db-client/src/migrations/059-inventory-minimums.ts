// Client migration 59 — each part's minimum stock per store (product-scope.md, "Beranda: the owner
// view").
//
// Mirrors server migration 0073. Only the owner's own numbers are rows; a part without one uses the
// minimum suggested from the store's last 30 days of use, counted when read.
import type { ClientMigration } from './types.js';

export const inventoryMinimumsMigration: ClientMigration = {
  version: 59,
  name: 'inventory_minimums',
  statements: [
    `CREATE TABLE inventory_minimums (
  store_id   TEXT NOT NULL,
  item_id    TEXT NOT NULL,
  tenant_id  TEXT NOT NULL,
  minimum    INTEGER NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (store_id, item_id)
)`,
  ],
};
