// Client migration 44 — supplier returns ("Retur ke supplier", purchasing module).
//
// Mirrors server migration 0050. A device holds returns where everyone it syncs for buys for the
// store, and credit notes only where they may also read bills.
import type { ClientMigration } from './types.js';

export const supplierReturnsMigration: ClientMigration = {
  version: 44,
  name: 'supplier_returns',
  statements: [
    `CREATE TABLE purchasing_returns (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL,
  store_id      TEXT NOT NULL,
  return_number TEXT NOT NULL,
  supplier_id   TEXT NOT NULL,
  order_id      TEXT,
  reason        TEXT NOT NULL,
  sent_by       TEXT NOT NULL,
  sent_at       INTEGER NOT NULL
)`,
    `CREATE INDEX idx_purchasing_returns_store ON purchasing_returns (store_id, sent_at)`,
    `CREATE TABLE purchasing_return_lines (
  return_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  item_id   TEXT NOT NULL,
  item_name TEXT NOT NULL,
  qty       INTEGER NOT NULL,
  place     TEXT NOT NULL,
  PRIMARY KEY (return_id, item_id)
)`,
    `CREATE TABLE purchasing_return_settlements (
  id        TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  store_id  TEXT NOT NULL,
  return_id TEXT NOT NULL,
  outcome   TEXT NOT NULL,
  note      TEXT,
  user_id   TEXT NOT NULL,
  at        INTEGER NOT NULL
)`,
    `CREATE INDEX idx_purchasing_return_settlements_return ON purchasing_return_settlements (return_id)`,
    `CREATE TABLE purchasing_return_settlement_lines (
  settlement_id TEXT NOT NULL,
  tenant_id     TEXT NOT NULL,
  item_id       TEXT NOT NULL,
  qty           INTEGER NOT NULL,
  PRIMARY KEY (settlement_id, item_id)
)`,
    `CREATE TABLE purchasing_credits (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  bill_id     TEXT,
  return_id   TEXT,
  amount      INTEGER NOT NULL,
  reference   TEXT,
  note        TEXT,
  created_by  TEXT NOT NULL,
  created_at  INTEGER NOT NULL
)`,
    `CREATE INDEX idx_purchasing_credits_store ON purchasing_credits (store_id, supplier_id)`,
  ],
};
