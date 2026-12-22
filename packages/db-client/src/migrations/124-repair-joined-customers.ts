// Client migration 124: a customer recorded twice (`repair`): the record they are kept under.
// Mirrors server migration 0179.
import type { ClientMigration } from './types.js';

export const repairJoinedCustomersMigration: ClientMigration = {
  version: 124,
  name: 'repair_joined_customers',
  statements: [`ALTER TABLE repair_customers ADD COLUMN joined_into TEXT`],
};
