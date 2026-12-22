// Client migration 117 — what a price category pays under Umum's price by item category (`sales`),
// and the category an item was filed under by each write of its details (`inventory`), so a sale is
// judged at the rule in force when it was made. Mirrors server migration 0170.
//
// The new tables rebuild both projections from the log. Until it reaches each item, the category it
// is in now is copied in.
import type { ClientMigration } from './types.js';

export const salesPriceRulesMigration: ClientMigration = {
  version: 117,
  name: 'sales_price_rules',
  statements: [
    `CREATE TABLE sales_price_rules (
  id               TEXT NOT NULL,
  tenant_id        TEXT NOT NULL,
  item_category_id TEXT NOT NULL,
  category_id      TEXT NOT NULL,
  percent          INTEGER,
  set_by           TEXT NOT NULL,
  set_at           INTEGER NOT NULL,
  PRIMARY KEY (id, category_id)
)`,
    `CREATE INDEX idx_sales_price_rules_tenant ON sales_price_rules (tenant_id, set_at)`,
    `CREATE TABLE inventory_item_categories (
  id          TEXT NOT NULL PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  item_id     TEXT NOT NULL,
  category_id TEXT,
  set_at      INTEGER NOT NULL
)`,
    `CREATE INDEX idx_inventory_item_categories_item ON inventory_item_categories (tenant_id, item_id, set_at)`,
    `INSERT INTO inventory_item_categories (id, tenant_id, item_id, category_id, set_at)
SELECT id, tenant_id, id, category_id, created_at FROM inventory_items`,
  ],
};
