// Client migration 138: pieces of a Kiriman that arrived broken, the arrival a decision on them
// wrote, and Kiriman of broken parts back to a Gudang (`inventory`). Mirrors server 0206.
import type { ClientMigration } from './types.js';

export const inventoryTransferDamageMigration: ClientMigration = {
  version: 138,
  name: 'inventory_transfer_damage',
  statements: [
    `ALTER TABLE inventory_transfers ADD COLUMN place TEXT NOT NULL DEFAULT 'stock'`,
    `ALTER TABLE inventory_transfer_arrivals ADD COLUMN settlement_id TEXT`,
    `CREATE TABLE inventory_transfer_damages (
  id           TEXT PRIMARY KEY,
  tenant_id    TEXT NOT NULL,
  store_id     TEXT NOT NULL,
  transfer_id  TEXT NOT NULL,
  note         TEXT,
  photo        TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  at           INTEGER NOT NULL,
  withdrawn_by TEXT,
  withdrawn_at INTEGER
)`,
    `CREATE INDEX idx_inventory_transfer_damages_transfer ON inventory_transfer_damages (transfer_id)`,
    `CREATE TABLE inventory_transfer_damage_lines (
  damage_id   TEXT NOT NULL,
  position    INTEGER NOT NULL,
  tenant_id   TEXT NOT NULL,
  transfer_id TEXT NOT NULL,
  item_id     TEXT NOT NULL,
  qty         INTEGER NOT NULL,
  PRIMARY KEY (damage_id, position)
)`,
    `CREATE INDEX idx_inventory_transfer_damage_lines_transfer ON inventory_transfer_damage_lines (transfer_id)`,
  ],
};
