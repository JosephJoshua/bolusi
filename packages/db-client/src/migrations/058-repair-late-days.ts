// Client migration 58 — when unfinished servisan are late (product-scope.md, "Beranda: the owner
// view").
//
// Mirrors server migration 0072. Each store may set after how many days a servisan that is not
// finished counts as late; until then it is 3.
import type { ClientMigration } from './types.js';

export const repairLateDaysMigration: ClientMigration = {
  version: 58,
  name: 'repair_late_days',
  statements: [
    `CREATE TABLE repair_store_late (
  store_id   TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  days       INTEGER NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL
)`,
  ],
};
