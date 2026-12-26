// Client migration 142: the months a store cost pays for, and how many months apart a regular cost
// is paid. Mirrors server migration 0210.
import type { ClientMigration } from './types.js';

export const moneyCostMonthsMigration: ClientMigration = {
  version: 142,
  name: 'money_cost_months',
  statements: [
    `ALTER TABLE money_entries ADD COLUMN cost_from TEXT`,
    `ALTER TABLE money_entries ADD COLUMN cost_months INTEGER`,
    `ALTER TABLE money_recurring_costs ADD COLUMN every_months INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE money_recurring_costs ADD COLUMN due_month TEXT`,
  ],
};
