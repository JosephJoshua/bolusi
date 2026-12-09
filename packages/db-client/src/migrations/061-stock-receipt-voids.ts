// Client migration 61 — voiding a received delivery or Kiriman arrival (product-scope.md, "Buy
// prices" and "Transfers between stores").
//
// Mirrors server migration 0080. A voided receipt or arrival keeps its row, marked with who voided
// it, when and why.
import type { ClientMigration } from './types.js';

export const stockReceiptVoidsMigration: ClientMigration = {
  version: 61,
  name: 'stock_receipt_voids',
  statements: ['purchasing_receipts', 'inventory_transfer_arrivals'].flatMap((table) => [
    `ALTER TABLE ${table} ADD COLUMN voided_by TEXT`,
    `ALTER TABLE ${table} ADD COLUMN voided_at INTEGER`,
    `ALTER TABLE ${table} ADD COLUMN void_reason TEXT`,
  ]),
};
