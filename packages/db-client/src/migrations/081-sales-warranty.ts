// Client migration 81 — "Garansi": each item category's warranty days and the swaps made under it
// (`sales`). Mirrors server migration 0113.
import type { ClientMigration } from './types.js';

export const salesWarrantyMigration: ClientMigration = {
  version: 81,
  name: 'sales_warranty',
  statements: [
    `CREATE TABLE sales_warranties (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  category_id TEXT NOT NULL,
  days        INTEGER NOT NULL,
  set_by      TEXT NOT NULL,
  set_at      INTEGER NOT NULL
)`,
    `CREATE INDEX idx_sales_warranties_category ON sales_warranties (tenant_id, category_id, set_at)`,
    `CREATE TABLE sales_warranty_claims (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  store_id   TEXT NOT NULL,
  sale_id    TEXT NOT NULL,
  item_id    TEXT NOT NULL,
  qty        INTEGER NOT NULL,
  reason     TEXT NOT NULL,
  claimed_by TEXT NOT NULL,
  claimed_at INTEGER NOT NULL
)`,
    `CREATE INDEX idx_sales_warranty_claims_sale ON sales_warranty_claims (sale_id)`,
  ],
};
