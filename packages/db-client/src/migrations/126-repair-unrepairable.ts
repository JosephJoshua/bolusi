// Client migration 126: a servisan its technician could not repair (`repair`). Mirrors server 0193.
//
// Why it could not be repaired on the servisan itself, and the store's fee for it beside its two
// cancellation fees (nothing until the owner sets one).
import type { ClientMigration } from './types.js';

export const repairUnrepairableMigration: ClientMigration = {
  version: 126,
  name: 'repair_unrepairable',
  statements: [
    `ALTER TABLE repair_tickets ADD COLUMN unrepairable_reason TEXT`,
    `ALTER TABLE repair_store_cancel_fees ADD COLUMN unrepairable INTEGER NOT NULL DEFAULT 0`,
  ],
};
