// Client migration 72 — commission on sales, an optional store setting (`pay`). Mirrors server
// migration 0102.
import type { ClientMigration } from './types.js';

export const salesCommissionMigration: ClientMigration = {
  version: 72,
  name: 'sales_commission',
  statements: [
    `CREATE TABLE pay_store_sales_rates (
  id                 TEXT PRIMARY KEY,
  tenant_id          TEXT NOT NULL,
  store_id           TEXT NOT NULL,
  commission_percent INTEGER,
  set_by             TEXT NOT NULL,
  set_at             INTEGER NOT NULL
)`,
    `CREATE INDEX idx_pay_store_sales_rates_store ON pay_store_sales_rates (store_id, set_at)`,
  ],
};
