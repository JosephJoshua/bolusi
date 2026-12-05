// Client migration 53 — price categories and each customer's category and bon limit (`sales`).
//
// Mirrors server migration 0063.
import type { ClientMigration } from './types.js';

export const salesPriceCategoriesMigration: ClientMigration = {
  version: 53,
  name: 'sales_price_categories',
  statements: [
    `CREATE TABLE sales_price_categories (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  name       TEXT NOT NULL,
  position   INTEGER NOT NULL,
  bon_limit  INTEGER NOT NULL,
  archived   INTEGER NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL
)`,
    `CREATE INDEX idx_sales_price_categories_tenant ON sales_price_categories (tenant_id, position)`,
    `CREATE TABLE sales_customer_categories (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  category_id TEXT,
  set_by      TEXT NOT NULL,
  set_at      INTEGER NOT NULL
)`,
    `CREATE INDEX idx_sales_customer_categories_customer ON sales_customer_categories (store_id, customer_id, set_at)`,
    `CREATE TABLE sales_customer_bon_limits (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  bon_limit   INTEGER,
  set_by      TEXT NOT NULL,
  set_at      INTEGER NOT NULL
)`,
    `CREATE INDEX idx_sales_customer_bon_limits_customer ON sales_customer_bon_limits (store_id, customer_id, set_at)`,
  ],
};
