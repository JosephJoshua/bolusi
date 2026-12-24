// Client migration 132: a customer's phone sent out of the store to be repaired elsewhere
// (`repair`): who has it, their number, since when and who sent it. Mirrors server 0199.
import type { ClientMigration } from './types.js';

export const repairSentOutMigration: ClientMigration = {
  version: 132,
  name: 'repair_sent_out',
  statements: [
    `ALTER TABLE repair_tickets ADD COLUMN out_to TEXT`,
    `ALTER TABLE repair_tickets ADD COLUMN out_phone TEXT`,
    `ALTER TABLE repair_tickets ADD COLUMN out_at INTEGER`,
    `ALTER TABLE repair_tickets ADD COLUMN out_by TEXT`,
  ],
};
