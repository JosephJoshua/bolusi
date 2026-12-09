// Client migration 71 — every sell price set, kept with the time it took effect (`sales`), so a
// sale is judged at the prices in force when it was made. Mirrors server migration 0098.
//
// The new tables rebuild the sales projection from the log. Until it reaches each item, the prices
// standing now are copied in, so a sale rung up during the rebuild still finds them.
import type { ClientMigration } from './types.js';

export const salesPriceHistoryMigration: ClientMigration = {
  version: 71,
  name: 'sales_price_history',
  statements: [
    `CREATE TABLE sales_price_history (
  id          TEXT NOT NULL,
  tenant_id   TEXT NOT NULL,
  item_id     TEXT NOT NULL,
  category_id TEXT NOT NULL,
  price       INTEGER,
  set_by      TEXT NOT NULL,
  set_at      INTEGER NOT NULL,
  PRIMARY KEY (id, category_id)
)`,
    `CREATE INDEX idx_sales_price_history_item ON sales_price_history (tenant_id, item_id, set_at)`,
    `INSERT INTO sales_price_history (id, tenant_id, item_id, category_id, price, set_by, set_at)
SELECT item_id, tenant_id, item_id, category_id, price, set_by, set_at FROM sales_prices`,
    `CREATE TABLE sales_store_price_history (
  id          TEXT NOT NULL,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  item_id     TEXT NOT NULL,
  category_id TEXT NOT NULL,
  price       INTEGER,
  set_by      TEXT NOT NULL,
  set_at      INTEGER NOT NULL,
  PRIMARY KEY (id, item_id, category_id)
)`,
    `CREATE INDEX idx_sales_store_price_history_item ON sales_store_price_history (store_id, item_id, set_at)`,
    `INSERT INTO sales_store_price_history
  (id, tenant_id, store_id, item_id, category_id, price, set_by, set_at)
SELECT store_id, tenant_id, store_id, item_id, category_id, price, set_by, set_at
  FROM sales_store_prices`,
  ],
};
