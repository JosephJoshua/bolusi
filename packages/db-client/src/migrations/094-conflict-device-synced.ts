// Client migration 94 — when a change flagged for reaching the server late had its device last
// sync before that push. Mirrors server migration 0127. Null for every other conflict.
import type { ClientMigration } from './types.js';

export const conflictDeviceSyncedMigration: ClientMigration = {
  version: 94,
  name: 'conflict_device_synced',
  statements: [`ALTER TABLE conflicts ADD COLUMN device_synced_at INTEGER`],
};
