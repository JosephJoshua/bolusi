// Client migration 103 — "Diskon nota": the discount a supplier takes off a whole nota, kept beside
// the bill's `charges`, which already has it taken off. Mirrors server migration 0139.
import type { ClientMigration } from './types.js';

export const billDiscountMigration: ClientMigration = {
  version: 103,
  name: 'bill_discount',
  statements: [`ALTER TABLE purchasing_bills ADD COLUMN discount INTEGER NOT NULL DEFAULT 0`],
};
