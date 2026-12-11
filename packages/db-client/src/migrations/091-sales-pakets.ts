// Client migration 91 — "Paket": a few items sold together at one price, every setting kept, and the
// pakets each sale applied (`sales`). Mirrors server migration 0124.
import type { ClientMigration } from './types.js';

export const salesPaketsMigration: ClientMigration = {
  version: 91,
  name: 'sales_pakets',
  statements: [
    `CREATE TABLE sales_paket_versions (
  id        TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  paket_id  TEXT NOT NULL,
  name      TEXT NOT NULL,
  items     TEXT NOT NULL,
  price     INTEGER NOT NULL,
  archived  INTEGER NOT NULL,
  set_by    TEXT NOT NULL,
  set_at    INTEGER NOT NULL
)`,
    `CREATE INDEX idx_sales_paket_versions_paket ON sales_paket_versions (tenant_id, paket_id, set_at)`,
    `CREATE TABLE sales_sale_pakets (
  sale_id   TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  store_id  TEXT NOT NULL,
  position  INTEGER NOT NULL,
  paket_id  TEXT NOT NULL,
  name      TEXT NOT NULL,
  count     INTEGER NOT NULL,
  saving    INTEGER NOT NULL,
  PRIMARY KEY (sale_id, position)
)`,
  ],
};
