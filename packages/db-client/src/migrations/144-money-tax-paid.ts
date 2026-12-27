// Client migration 144: the month a PPh final payment in the owners' book is for. Mirrors server
// migration 0212.
import type { ClientMigration } from './types.js';

export const moneyTaxPaidMigration: ClientMigration = {
  version: 144,
  name: 'money_tax_paid',
  statements: [`ALTER TABLE money_owner_entries ADD COLUMN tax_month TEXT`],
};
