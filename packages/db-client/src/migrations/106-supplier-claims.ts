// Client migration 106 — supplier warranty claims (owner decision 2026-12-16): why parts went into
// Rusak, how long a supplier (or one part) is covered, and how a return travels with what its
// shipping cost. What is claimable is worked out on read; nothing of it is stored.
//
// Mirrors server migration 0144.
import type { ClientMigration } from './types.js';

export const supplierClaimsMigration: ClientMigration = {
  version: 106,
  name: 'supplier_claims',
  statements: [
    `ALTER TABLE inventory_movements ADD COLUMN rusak_cause TEXT`,
    `ALTER TABLE purchasing_suppliers ADD COLUMN warranty_days INTEGER`,
    `CREATE TABLE purchasing_item_warranties (
  item_id    TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  days       INTEGER,
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL
)`,
    `CREATE TABLE purchasing_return_tracking (
  return_id  TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  store_id   TEXT NOT NULL,
  courier    TEXT,
  resi       TEXT,
  photo_json TEXT,
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL
)`,
    `CREATE TABLE purchasing_return_shipping (
  id        TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  store_id  TEXT NOT NULL,
  return_id TEXT NOT NULL,
  amount    INTEGER NOT NULL,
  drawer    TEXT NOT NULL,
  paid_by   TEXT NOT NULL,
  paid_at   INTEGER NOT NULL
)`,
    `CREATE INDEX idx_purchasing_return_shipping_return ON purchasing_return_shipping (store_id, return_id)`,
  ],
};
