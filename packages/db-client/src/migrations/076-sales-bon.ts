// Client migration 76 — what a sale left on bon (`sales`). Mirrors server migration 0106.
import type { ClientMigration } from './types.js';

export const salesBonMigration: ClientMigration = {
  version: 76,
  name: 'sales_bon',
  statements: [`ALTER TABLE sales_sales ADD COLUMN bon INTEGER NOT NULL DEFAULT 0`],
};
