// Client migration 102: the technician queue (`repair`). Mirrors server 0139.
//
// Which repair types each technician of a store takes, and the servisan whose customer waits in
// the store, which go first in the queue.
import type { ClientMigration } from './types.js';

export const repairQueueMigration: ClientMigration = {
  version: 102,
  name: 'repair_queue',
  statements: [
    `CREATE TABLE repair_store_skills (
  store_id    TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  skills_json TEXT NOT NULL,
  updated_by  TEXT NOT NULL,
  updated_at  INTEGER NOT NULL
)`,
    `CREATE TABLE repair_ticket_waiting (
  ticket_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  store_id  TEXT NOT NULL,
  since     INTEGER NOT NULL,
  set_by    TEXT NOT NULL
)`,
  ],
};
