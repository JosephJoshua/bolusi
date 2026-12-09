// Client migration 65 — the owners' book (owner decision 2026-12-09): supplier and Gudang payments
// through a bank account or the owner's own money. Mirrors server migration 0089. Only a device
// holding the owners' read keeps rows here; a store device leaves it empty.
import type { ClientMigration } from './types.js';

export const moneyOwnerBookMigration: ClientMigration = {
  version: 65,
  name: 'money_owner_book',
  statements: [
    `CREATE TABLE money_owner_entries (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  kind        TEXT NOT NULL,
  account     TEXT NOT NULL,
  amount      INTEGER NOT NULL,
  created_by  TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  voided_by   TEXT,
  voided_at   INTEGER,
  void_reason TEXT
)`,
    `CREATE INDEX idx_money_owner_entries_store ON money_owner_entries (store_id, created_at)`,
    `CREATE TABLE money_owner_lines (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL,
  store_id      TEXT NOT NULL,
  entry_id      TEXT NOT NULL,
  account       TEXT NOT NULL,
  document_kind TEXT,
  document_id   TEXT,
  debit         INTEGER NOT NULL,
  credit        INTEGER NOT NULL,
  at            INTEGER NOT NULL
)`,
    `CREATE INDEX idx_money_owner_lines_entry ON money_owner_lines (entry_id)`,
    `CREATE INDEX idx_money_owner_lines_store_account ON money_owner_lines (store_id, account, at)`,
  ],
};
