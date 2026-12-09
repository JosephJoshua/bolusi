// Client migration 67 — sales at the counter: the sale and its lines (`sales`). Mirrors server
// migration 0091.
import type { ClientMigration } from './types.js';

export const salesSalesMigration: ClientMigration = {
  version: 67,
  name: 'sales_sales',
  statements: [
    `CREATE TABLE sales_sales (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  sale_number TEXT NOT NULL,
  customer_id TEXT,
  category_id TEXT NOT NULL,
  total       INTEGER NOT NULL,
  pieces      INTEGER NOT NULL,
  sold_by     TEXT NOT NULL,
  sold_at     INTEGER NOT NULL,
  settled_by  TEXT,
  settled_at  INTEGER
)`,
    `CREATE INDEX idx_sales_sales_store ON sales_sales (store_id, sold_at)`,
    `CREATE INDEX idx_sales_sales_number ON sales_sales (store_id, sale_number)`,
    `CREATE TABLE sales_sale_lines (
  sale_id    TEXT NOT NULL,
  tenant_id  TEXT NOT NULL,
  store_id   TEXT NOT NULL,
  position   INTEGER NOT NULL,
  item_id    TEXT NOT NULL,
  name       TEXT NOT NULL,
  qty        INTEGER NOT NULL,
  unit_price INTEGER NOT NULL,
  PRIMARY KEY (sale_id, item_id)
)`,
  ],
};
