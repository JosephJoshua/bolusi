// Client migration 78 — guided bookkeeping entries in the owners' book: equipment, loans and
// opening balances. Mirrors server migration 0108.
import type { ClientMigration } from './types.js';

export const moneyBooksMigration: ClientMigration = {
  version: 78,
  name: 'money_books',
  statements: [
    `ALTER TABLE money_owner_entries ADD COLUMN name TEXT`,
    `ALTER TABLE money_owner_entries ADD COLUMN life_months INTEGER`,
    `ALTER TABLE money_owner_entries ADD COLUMN interest INTEGER`,
    `ALTER TABLE money_owner_entries ADD COLUMN loan_id TEXT`,
  ],
};
