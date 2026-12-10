// Client migration 84 — how many days a category's bon may stay unpaid (`sales`). Mirrors server
// migration 0116.
import type { ClientMigration } from './types.js';

export const salesBonDaysMigration: ClientMigration = {
  version: 84,
  name: 'sales_bon_days',
  statements: [
    `ALTER TABLE sales_price_categories ADD COLUMN bon_days INTEGER NOT NULL DEFAULT 30`,
  ],
};
