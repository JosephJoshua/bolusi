// Client migration 133: what an outside technician asks for each repair of theirs (`repair`), one row
// each time a phone comes back from one. Mirrors server 0200.
import type { ClientMigration } from './types.js';

export const repairOutsideJobsMigration: ClientMigration = {
  version: 133,
  name: 'repair_outside_jobs',
  statements: [
    `CREATE TABLE repair_outside_jobs (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  store_id   TEXT NOT NULL,
  ticket_id  TEXT NOT NULL,
  technician TEXT NOT NULL,
  back_by    TEXT NOT NULL,
  back_at    INTEGER NOT NULL,
  price      INTEGER
)`,
    `CREATE INDEX idx_repair_outside_jobs_ticket ON repair_outside_jobs (ticket_id)`,
    `CREATE INDEX idx_repair_outside_jobs_store ON repair_outside_jobs (store_id, back_at)`,
  ],
};
