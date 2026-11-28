// Client migration 38 — checking the phones in the store (product-scope.md, "Where each phone is").
//
// Mirrors server migration 0043. A check is one row, and each phone it named one more.
import type { ClientMigration } from './types.js';

export const repairPhoneChecksMigration: ClientMigration = {
  version: 38,
  name: 'repair_phone_checks',
  statements: [
    `CREATE TABLE repair_phone_checks (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  store_id   TEXT NOT NULL,
  checked_by TEXT NOT NULL,
  checked_at INTEGER NOT NULL,
  found      INTEGER NOT NULL,
  missing    INTEGER NOT NULL,
  shelf      INTEGER NOT NULL
)`,
    `CREATE INDEX idx_repair_phone_checks_store ON repair_phone_checks (store_id, checked_at)`,
    `CREATE TABLE repair_phone_check_items (
  check_id   TEXT NOT NULL,
  ticket_id  TEXT NOT NULL,
  tenant_id  TEXT NOT NULL,
  store_id   TEXT NOT NULL,
  found      INTEGER NOT NULL,
  checked_at INTEGER NOT NULL,
  PRIMARY KEY (check_id, ticket_id)
)`,
    `CREATE INDEX idx_repair_phone_check_items_ticket ON repair_phone_check_items (ticket_id, checked_at)`,
  ],
};
