// Client migration 75 — a sale's discount and its reason (`sales`). Mirrors server migration 0105.
import type { ClientMigration } from './types.js';

export const salesDiscountMigration: ClientMigration = {
  version: 75,
  name: 'sales_discount',
  statements: [
    `ALTER TABLE sales_sales ADD COLUMN discount INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE sales_sales ADD COLUMN discount_reason TEXT`,
  ],
};
