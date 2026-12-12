// Client migration 95 — conflicts follow what their reader may read: one about a change the device
// may not read is no longer sent to it. Forgetting the read set makes the next pull treat
// everything outside it as dropped (core sync/pull.ts `followReadSet`), which takes off the disk the
// conflicts it already holds about such changes. A device that never pulled has nothing to drop.
import type { ClientMigration } from './types.js';

export const conflictReadScopeMigration: ClientMigration = {
  version: 95,
  name: 'conflict_read_scope',
  statements: [`UPDATE sync_state SET read_set = NULL WHERE pull_cursor > 0`],
};
