// Client migration 134: a repair done by another of the business's stores (`repair`), one row per
// phone sent, held by both stores. Mirrors server 0201.
import type { ClientMigration } from './types.js';

export const repairStoreJobsMigration: ClientMigration = {
  version: 134,
  name: 'repair_store_jobs',
  statements: [
    `CREATE TABLE repair_store_jobs (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL,
  store_id        TEXT NOT NULL,
  to_store_id     TEXT NOT NULL,
  ticket_id       TEXT,
  ticket_number   TEXT,
  device_brand    TEXT,
  device_model    TEXT,
  device_color    TEXT,
  device_imei     TEXT,
  device_passcode TEXT,
  complaint       TEXT,
  note            TEXT,
  sent_by         TEXT,
  sent_at         INTEGER,
  taken_ticket_id TEXT,
  taken_by        TEXT,
  taken_at        INTEGER,
  price           INTEGER,
  repaired        INTEGER,
  returned_by     TEXT,
  returned_at     INTEGER,
  closed_by       TEXT,
  closed_at       INTEGER
)`,
    `CREATE INDEX idx_repair_store_jobs_taken ON repair_store_jobs (taken_ticket_id)`,
    `CREATE INDEX idx_repair_store_jobs_ticket ON repair_store_jobs (ticket_id)`,
    `CREATE INDEX idx_repair_store_jobs_to ON repair_store_jobs (to_store_id, sent_at)`,
    `ALTER TABLE repair_outside_jobs ADD COLUMN store_job_id TEXT`,
  ],
};
