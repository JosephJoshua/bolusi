// Client migration 68 — a cart being paid by QR before it is rung up (`sales`). Mirrors server
// migration 0092.
import type { ClientMigration } from './types.js';

export const salesCheckoutsMigration: ClientMigration = {
  version: 68,
  name: 'sales_checkouts',
  statements: [
    `CREATE TABLE sales_checkouts (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  sale_number TEXT NOT NULL,
  total       INTEGER NOT NULL,
  opened_by   TEXT NOT NULL,
  opened_at   INTEGER NOT NULL
)`,
    `CREATE INDEX idx_sales_checkouts_number ON sales_checkouts (store_id, sale_number)`,
  ],
};
