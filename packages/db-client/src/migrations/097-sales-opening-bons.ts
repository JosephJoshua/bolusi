// Client migration 97 — "Mulai pakai Bolusi": what each customer owed on bon before the store
// started with Bolusi, and when it is due (`sales`). Mirrors server migration 0130.
import type { ClientMigration } from './types.js';

export const salesOpeningBonsMigration: ClientMigration = {
  version: 97,
  name: 'sales_opening_bons',
  statements: [
    `CREATE TABLE sales_opening_bons (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  amount      INTEGER NOT NULL,
  due_on      INTEGER NOT NULL,
  note        TEXT,
  recorded_by TEXT NOT NULL,
  recorded_at INTEGER NOT NULL,
  voided_by   TEXT,
  voided_at   INTEGER,
  void_reason TEXT
)`,
    `CREATE INDEX idx_sales_opening_bons_customer ON sales_opening_bons (tenant_id, store_id, customer_id)`,
  ],
};
