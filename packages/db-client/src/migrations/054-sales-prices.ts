// Client migration 54 — sell prices per price category: the business's list and each store's own
// (`sales`).
//
// Mirrors server migration 0064.
import type { ClientMigration } from './types.js';

export const salesPricesMigration: ClientMigration = {
  version: 54,
  name: 'sales_prices',
  statements: [
    `CREATE TABLE sales_prices (
  tenant_id   TEXT NOT NULL,
  item_id     TEXT NOT NULL,
  category_id TEXT NOT NULL,
  price       INTEGER NOT NULL,
  set_by      TEXT NOT NULL,
  set_at      INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, item_id, category_id)
)`,
    `CREATE TABLE sales_store_prices (
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  item_id     TEXT NOT NULL,
  category_id TEXT NOT NULL,
  price       INTEGER NOT NULL,
  set_by      TEXT NOT NULL,
  set_at      INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, store_id, item_id, category_id)
)`,
    `CREATE INDEX idx_sales_store_prices_store ON sales_store_prices (store_id, item_id)`,
  ],
};
