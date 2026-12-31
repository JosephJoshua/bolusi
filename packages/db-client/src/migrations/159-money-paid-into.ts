// Client migration 159: the bank account a QRIS code or card machine pays into, and whether a bank
// account takes transfers from customers itself (`money`). Mirrors server migration 0238.
import type { ClientMigration } from './types.js';

export const moneyPaidIntoMigration: ClientMigration = {
  version: 159,
  name: 'money_paid_into',
  statements: [
    `ALTER TABLE money_accounts ADD COLUMN paid_into TEXT`,
    `ALTER TABLE money_accounts ADD COLUMN takes_transfers INTEGER NOT NULL DEFAULT 1`,
  ],
};
