// Client migration 163: bills sent to customers who owe, and the day each promised to pay. Mirrors
// server migration 0244.
import type { ClientMigration } from './types.js';

export const salesBillingsMigration: ClientMigration = {
  version: 163,
  name: 'sales_billings',
  statements: [
    `CREATE TABLE sales_billings (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  kind        TEXT NOT NULL,
  promised_on INTEGER,
  made_by     TEXT NOT NULL,
  made_at     INTEGER NOT NULL
)`,
    `CREATE INDEX idx_sales_billings_customer ON sales_billings (store_id, customer_id, made_at)`,
  ],
};
