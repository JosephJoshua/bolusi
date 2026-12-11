// Client migration 89 — "Pembulatan tunai": each store's step for rounding a sale paid all in cash,
// and what a sale was rounded by (`sales`). Mirrors server migration 0122.
import type { ClientMigration } from './types.js';

export const salesCashRoundingMigration: ClientMigration = {
  version: 89,
  name: 'sales_cash_rounding',
  statements: [
    `CREATE TABLE sales_cash_rounding (
  id        TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  store_id  TEXT NOT NULL,
  step      INTEGER NOT NULL,
  set_by    TEXT NOT NULL,
  set_at    INTEGER NOT NULL
)`,
    `CREATE INDEX idx_sales_cash_rounding_store ON sales_cash_rounding (tenant_id, store_id, set_at)`,
    `ALTER TABLE sales_sales ADD COLUMN rounding INTEGER NOT NULL DEFAULT 0`,
  ],
};
