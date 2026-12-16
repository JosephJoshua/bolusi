// Client migration 102 — "Diskon nota": the discount a supplier takes off a whole nota, kept beside
// the bill's `charges`, which already has it taken off. Mirrors server migration 0138.
import type { ClientMigration } from './types.js';

export const billDiscountMigration: ClientMigration = {
  version: 102,
  name: 'bill_discount',
  statements: [`ALTER TABLE purchasing_bills ADD COLUMN discount INTEGER NOT NULL DEFAULT 0`],
};
