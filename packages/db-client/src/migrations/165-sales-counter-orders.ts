// Client migration 165: "Kirim ke kasir", goods a salesperson sends to the cashier to be paid, the
// order a sale was made from, and who rang up a sale that counts for someone else. Mirrors server
// migration 0246.
import type { ClientMigration } from './types.js';

export const salesCounterOrdersMigration: ClientMigration = {
  version: 165,
  name: 'sales_counter_orders',
  statements: [
    `CREATE TABLE sales_counter_orders (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  customer_id TEXT,
  category_id TEXT NOT NULL,
  lines       TEXT NOT NULL,
  total       INTEGER NOT NULL,
  sent_by     TEXT NOT NULL,
  sent_at     INTEGER NOT NULL,
  taken_by    TEXT,
  taken_at    INTEGER,
  released_at INTEGER,
  closed_by   TEXT,
  closed_at   INTEGER,
  close_why   TEXT
)`,
    `CREATE INDEX idx_sales_counter_orders_sent ON sales_counter_orders (tenant_id, store_id, sent_at)`,
    `ALTER TABLE sales_sales ADD COLUMN order_id TEXT`,
    `ALTER TABLE sales_sales ADD COLUMN cashier_id TEXT`,
    `CREATE INDEX idx_sales_sales_order ON sales_sales (order_id)`,
  ],
};
