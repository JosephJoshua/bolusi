// Client migration 128: when a store is open each weekday, and the dates it is closed (`repair`).
// Mirrors server migration 0195.
import type { ClientMigration } from './types.js';

export const repairStoreHoursMigration: ClientMigration = {
  version: 128,
  name: 'repair_store_hours',
  statements: [
    `CREATE TABLE repair_store_hours (
  id        TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  store_id  TEXT NOT NULL,
  week_json TEXT NOT NULL,
  set_by    TEXT NOT NULL,
  set_at    INTEGER NOT NULL
)`,
    `CREATE INDEX idx_repair_store_hours_store ON repair_store_hours (store_id, set_at)`,
    `CREATE TABLE repair_store_closures (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  store_id   TEXT NOT NULL,
  from_day   TEXT NOT NULL,
  to_day     TEXT NOT NULL,
  note       TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  voided_by  TEXT,
  voided_at  INTEGER
)`,
    `CREATE INDEX idx_repair_store_closures_store ON repair_store_closures (store_id, from_day)`,
  ],
};
