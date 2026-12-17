// Client migration 109: Titip jual, goods a supplier leaves at a store and is paid for only as
// they are gone (`inventory`, `purchasing`). Mirrors server migration 0145.
//
// Whose goods an item is sits on the item, for the badge and the stock rules. The payout a piece is
// a cost, kept apart in `inventory_consignment_terms`, which only devices whose people read costs
// ever fill. Each visit that left pieces or took them back is a `purchasing_consignment_moves` row.
// `inventory_movement_owners` is whose goods each movement was when the server judged it, and
// `purchasing_payments.consignment` marks money paid through "Bayar titip jual".
import type { ClientMigration } from './types.js';

export const titipJualMigration: ClientMigration = {
  version: 109,
  name: 'titip_jual',
  statements: [
    `ALTER TABLE inventory_items ADD COLUMN consignment_supplier_id TEXT`,
    `CREATE TABLE inventory_consignment_terms (
  id          TEXT NOT NULL PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  item_id     TEXT NOT NULL,
  supplier_id TEXT,
  payout      INTEGER,
  set_by      TEXT NOT NULL,
  set_at      INTEGER NOT NULL
)`,
    `CREATE INDEX idx_inventory_consignment_terms_item ON inventory_consignment_terms (item_id, set_at)`,
    `CREATE TABLE inventory_movement_owners (
  movement_id TEXT NOT NULL PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  item_id     TEXT NOT NULL,
  supplier_id TEXT
)`,
    `CREATE INDEX idx_inventory_movement_owners_item ON inventory_movement_owners (item_id, store_id)`,
    `ALTER TABLE purchasing_payments ADD COLUMN consignment INTEGER NOT NULL DEFAULT 0`,
    `CREATE TABLE purchasing_consignment_moves (
  id          TEXT NOT NULL PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  direction   TEXT NOT NULL,
  label       TEXT NOT NULL,
  note        TEXT,
  user_id     TEXT NOT NULL,
  at          INTEGER NOT NULL
)`,
    `CREATE INDEX idx_purchasing_consignment_moves_supplier ON purchasing_consignment_moves (store_id, supplier_id, at)`,
    `CREATE TABLE purchasing_consignment_move_lines (
  move_id   TEXT NOT NULL,
  position  INTEGER NOT NULL,
  tenant_id TEXT NOT NULL,
  item_id   TEXT NOT NULL,
  qty       INTEGER NOT NULL,
  place     TEXT NOT NULL,
  PRIMARY KEY (move_id, position)
)`,
  ],
};
