// Client migration 116 — carts emptied before they were paid, for Kontrol staf. Mirrors server
// migration 0170.
import type { ClientMigration } from './types.js';

export const salesEmptiedCartsMigration: ClientMigration = {
  version: 116,
  name: 'sales_emptied_carts',
  statements: [
    `CREATE TABLE sales_emptied_carts (
  id         TEXT PRIMARY KEY NOT NULL,
  tenant_id  TEXT NOT NULL,
  store_id   TEXT NOT NULL,
  lines      TEXT NOT NULL,
  total      INTEGER,
  emptied_by TEXT NOT NULL,
  emptied_at INTEGER NOT NULL
)`,
  ],
};
