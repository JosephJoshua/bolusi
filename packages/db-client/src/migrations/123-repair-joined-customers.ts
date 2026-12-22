// Client migration 123: a customer recorded twice (`repair`): the record they are kept under.
// Mirrors server migration 0178.
import type { ClientMigration } from './types.js';

export const repairJoinedCustomersMigration: ClientMigration = {
  version: 123,
  name: 'repair_joined_customers',
  statements: [`ALTER TABLE repair_customers ADD COLUMN joined_into TEXT`],
};
