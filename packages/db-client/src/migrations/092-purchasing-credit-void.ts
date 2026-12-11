// Client migration 92 — a supplier's credit note voided by an owner, with why
// (purchasing.supplier_credit_voided). Mirrors server migration 0125.
import type { ClientMigration } from './types.js';

export const purchasingCreditVoidMigration: ClientMigration = {
  version: 92,
  name: 'purchasing_credit_void',
  statements: [
    `ALTER TABLE purchasing_credits ADD COLUMN voided_at INTEGER`,
    `ALTER TABLE purchasing_credits ADD COLUMN voided_by TEXT`,
    `ALTER TABLE purchasing_credits ADD COLUMN void_reason TEXT`,
  ],
};
