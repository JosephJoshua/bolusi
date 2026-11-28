// Client migration 35 — stock opname (inventory module).
//
// Mirrors server migration 0039. Each count is its own row; a part's count is its latest by `at`,
// so the (opname, part, at) index serves every read of an opname's counts.
import type { ClientMigration } from './types.js';

export const stockOpnameMigration: ClientMigration = {
  version: 35,
  name: 'stock-opname',
  statements: [
    `CREATE TABLE inventory_opnames (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL,
  store_id        TEXT NOT NULL,
  opname_number   TEXT NOT NULL,
  category_ids    TEXT,
  note            TEXT,
  stage           TEXT NOT NULL,
  started_by      TEXT NOT NULL,
  started_at      INTEGER NOT NULL,
  submitted_by    TEXT,
  submitted_at    INTEGER,
  closed_by       TEXT,
  closed_at       INTEGER,
  close_note      TEXT,
  missing_as_zero INTEGER NOT NULL
)`,
    `CREATE INDEX idx_inventory_opnames_store ON inventory_opnames (store_id, started_at)`,
    `CREATE TABLE inventory_opname_recounts (
  opname_id TEXT NOT NULL,
  item_id   TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  asked_by  TEXT NOT NULL,
  asked_at  INTEGER NOT NULL,
  from_user TEXT,
  PRIMARY KEY (opname_id, item_id)
)`,
    `CREATE TABLE inventory_opname_sheets (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  store_id   TEXT NOT NULL,
  opname_id  TEXT NOT NULL,
  printed_by TEXT NOT NULL,
  printed_at INTEGER NOT NULL
)`,
    `CREATE INDEX idx_inventory_opname_sheets_opname ON inventory_opname_sheets (opname_id)`,
    `CREATE TABLE inventory_opname_counts (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  store_id   TEXT NOT NULL,
  opname_id  TEXT NOT NULL,
  item_id    TEXT NOT NULL,
  counted    INTEGER NOT NULL,
  counted_at INTEGER NOT NULL,
  sheet_id   TEXT,
  user_id    TEXT NOT NULL,
  at         INTEGER NOT NULL
)`,
    `CREATE INDEX idx_inventory_opname_counts_opname ON inventory_opname_counts (opname_id, item_id, at)`,
  ],
};
