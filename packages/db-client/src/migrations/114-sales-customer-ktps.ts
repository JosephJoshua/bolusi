// Client migration 114: the KTP kept for a customer, read by owners only, and the mark that tells the
// counter there is one. Mirrors server migration 0168.
import type { ClientMigration } from './types.js';

export const salesCustomerKtpsMigration: ClientMigration = {
  version: 114,
  name: 'sales_customer_ktps',
  statements: [
    `CREATE TABLE sales_customer_ktps (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  nik         TEXT NOT NULL,
  name        TEXT NOT NULL,
  photo_json  TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  recorded_at INTEGER NOT NULL
)`,
    `CREATE INDEX idx_sales_customer_ktps_customer ON sales_customer_ktps (store_id, customer_id, recorded_at)`,
    `CREATE TABLE sales_customer_ktp_marks (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  marked_by   TEXT NOT NULL,
  marked_at   INTEGER NOT NULL
)`,
    `CREATE INDEX idx_sales_customer_ktp_marks_customer ON sales_customer_ktp_marks (store_id, customer_id, marked_at)`,
  ],
};
