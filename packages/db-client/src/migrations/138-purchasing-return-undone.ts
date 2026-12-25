// Client migration 138: a supplier's answer on a return (Diganti, Ditolak) an owner undid
// (`purchasing`). Mirrors server 0206.
import type { ClientMigration } from './types.js';

export const purchasingReturnUndoneMigration: ClientMigration = {
  version: 138,
  name: 'purchasing_return_undone',
  statements: [
    `CREATE TABLE purchasing_return_undone (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  store_id   TEXT NOT NULL,
  return_id  TEXT NOT NULL,
  outcome    TEXT NOT NULL,
  note       TEXT,
  settled_by TEXT NOT NULL,
  settled_at INTEGER NOT NULL,
  undone_by  TEXT NOT NULL,
  undone_at  INTEGER NOT NULL,
  reason     TEXT NOT NULL
)`,
    `CREATE INDEX idx_purchasing_return_undone_return ON purchasing_return_undone (return_id)`,
  ],
};
