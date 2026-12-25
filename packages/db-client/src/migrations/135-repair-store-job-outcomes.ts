// Client migration 135: what the two stores of a repair between them still have to tell each other
// (`repair`): the first store's earlier servisan the phone comes back from, and that the other store
// lost the phone. Mirrors server 0202.
import type { ClientMigration } from './types.js';

export const repairStoreJobOutcomesMigration: ClientMigration = {
  version: 135,
  name: 'repair_store_job_outcomes',
  statements: [
    `ALTER TABLE repair_store_jobs ADD COLUMN claim_of TEXT`,
    `ALTER TABLE repair_store_jobs ADD COLUMN lost_at INTEGER`,
  ],
};
