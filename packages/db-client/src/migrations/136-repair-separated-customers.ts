// Client migration 136: which record a customer separated again was joined into (`repair`), so a
// sale saved offline before hearing of it keeps that record's terms. Mirrors server 0203.
import type { ClientMigration } from './types.js';

export const repairSeparatedCustomersMigration: ClientMigration = {
  version: 136,
  name: 'repair_separated_customers',
  statements: [`ALTER TABLE repair_customers ADD COLUMN separated_from TEXT`],
};
