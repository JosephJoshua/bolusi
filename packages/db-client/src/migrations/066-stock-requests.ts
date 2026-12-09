// Client migration 66 — Permintaan barang (owner decision 2026-12-09): a store's ask for parts from a
// Gudang or another store. Mirrors server migration 0090.
import type { ClientMigration } from './types.js';

export const stockRequestsMigration: ClientMigration = {
  version: 66,
  name: 'stock_requests',
  statements: [
    `CREATE TABLE inventory_stock_requests (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL,
  store_id      TEXT NOT NULL,
  from_store_id TEXT NOT NULL,
  lines_json    TEXT NOT NULL,
  note          TEXT,
  created_by    TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  closed_as     TEXT,
  closed_by     TEXT,
  closed_at     INTEGER,
  close_reason  TEXT,
  transfer_id   TEXT
)`,
    `CREATE INDEX idx_inventory_stock_requests_store ON inventory_stock_requests (store_id)`,
    `CREATE INDEX idx_inventory_stock_requests_from ON inventory_stock_requests (from_store_id)`,
  ],
};
