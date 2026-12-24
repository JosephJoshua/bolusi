// Client migration 131: money moved between the store's bank accounts, and the bank's charge for a
// move (`money`, "Pindah dari rekening"). Mirrors server migration 0198.
import type { ClientMigration } from './types.js';

export const moneyBankMovesMigration: ClientMigration = {
  version: 131,
  name: 'money_bank_moves',
  statements: [
    `ALTER TABLE money_owner_entries ADD COLUMN to_account TEXT`,
    `ALTER TABLE money_owner_entries ADD COLUMN move_id TEXT`,
  ],
};
