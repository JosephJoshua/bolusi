// Client migration 63 — Kiriman tracking (owner decision 2026-12-09): how a Kiriman travels, as its
// sender noted it. Mirrors server migration 0087; both stores of the Kiriman hold it.
import type { ClientMigration } from './types.js';

export const kirimanTrackingMigration: ClientMigration = {
  version: 63,
  name: 'kiriman_tracking',
  statements: [
    `CREATE TABLE inventory_transfer_tracking (
  transfer_id TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  carrier     TEXT,
  resi        TEXT,
  boxes       INTEGER,
  expected_on INTEGER,
  updated_by  TEXT NOT NULL,
  updated_at  INTEGER NOT NULL
)`,
  ],
};
