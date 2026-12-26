// Client migration 140: a loan's monthly instalment and the day it is due, in the owners' book.
// Mirrors server migration 0208.
import type { ClientMigration } from './types.js';

export const moneyLoanDueMigration: ClientMigration = {
  version: 140,
  name: 'money_loan_due',
  statements: [
    `ALTER TABLE money_owner_entries ADD COLUMN due_day INTEGER`,
    `ALTER TABLE money_owner_entries ADD COLUMN installment INTEGER`,
    `ALTER TABLE money_owner_entries ADD COLUMN due_from TEXT`,
  ],
};
