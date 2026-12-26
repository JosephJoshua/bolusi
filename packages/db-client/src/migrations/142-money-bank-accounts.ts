// Client migration 142: the bank account behind a transfer method (`money`): bank, number and
// holder, as JSON. Mirrors server migration 0210.
import type { ClientMigration } from './types.js';

export const moneyBankAccountsMigration: ClientMigration = {
  version: 142,
  name: 'money_bank_accounts',
  statements: [`ALTER TABLE money_accounts ADD COLUMN bank_json TEXT`],
};
