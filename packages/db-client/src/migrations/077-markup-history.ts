// Client migration 77 — every markup a Gudang set on a category, kept with the time it took effect
// (`inventory`), so a Kiriman is priced at the markup in force when it was sent. Mirrors server
// migration 0107.
//
// The new table rebuilds the inventory projection from the log. Until it reaches each category, the
// markups standing now are copied in, so harga kirim read during the rebuild still finds them.
import type { ClientMigration } from './types.js';

export const markupHistoryMigration: ClientMigration = {
  version: 77,
  name: 'markup_history',
  statements: [
    `CREATE TABLE inventory_markup_history (
  id          TEXT NOT NULL PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  category_id TEXT NOT NULL,
  percent     INTEGER,
  set_by      TEXT NOT NULL,
  set_at      INTEGER NOT NULL
)`,
    `CREATE INDEX idx_inventory_markup_history_category ON inventory_markup_history (store_id, category_id, set_at)`,
    `INSERT INTO inventory_markup_history (id, tenant_id, store_id, category_id, percent, set_by, set_at)
SELECT store_id || ':' || category_id, tenant_id, store_id, category_id, percent, updated_by, updated_at
  FROM inventory_markups`,
  ],
};
