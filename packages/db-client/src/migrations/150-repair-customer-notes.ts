// Client migration 150: what the staff keep in mind about a customer (`repair`). Mirrors server 0225.
import type { ClientMigration } from './types.js';

export const repairCustomerNotesMigration: ClientMigration = {
  version: 150,
  name: 'repair_customer_notes',
  statements: [`ALTER TABLE repair_customers ADD COLUMN note TEXT`],
};
