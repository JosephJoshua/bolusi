// Client migration 80 — "Retur barang": pieces brought back from a sale (`sales`). Mirrors server
// migration 0112.
import type { ClientMigration } from './types.js';

export const salesReturnsMigration: ClientMigration = {
  version: 80,
  name: 'sales_returns',
  statements: [
    `CREATE TABLE sales_returns (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  sale_id     TEXT NOT NULL,
  amount      INTEGER NOT NULL,
  reason      TEXT NOT NULL,
  returned_by TEXT NOT NULL,
  returned_at INTEGER NOT NULL
)`,
    `CREATE INDEX idx_sales_returns_sale ON sales_returns (sale_id)`,
    `CREATE TABLE sales_return_lines (
  return_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  store_id  TEXT NOT NULL,
  sale_id   TEXT NOT NULL,
  item_id   TEXT NOT NULL,
  qty       INTEGER NOT NULL,
  damaged   INTEGER NOT NULL,
  PRIMARY KEY (return_id, item_id)
)`,
    `CREATE INDEX idx_sales_return_lines_sale ON sales_return_lines (sale_id)`,
  ],
};
