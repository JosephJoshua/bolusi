// Client migration 79 — who cancelled a sale, when and why (`sales`). Mirrors server migration 0111.
import type { ClientMigration } from './types.js';

export const salesCancelMigration: ClientMigration = {
  version: 79,
  name: 'sales_cancel',
  statements: [
    `ALTER TABLE sales_sales ADD COLUMN cancelled_by TEXT`,
    `ALTER TABLE sales_sales ADD COLUMN cancelled_at INTEGER`,
    `ALTER TABLE sales_sales ADD COLUMN cancel_reason TEXT`,
  ],
};
