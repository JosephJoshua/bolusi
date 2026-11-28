// Client migration 46 — Kas cash-out controls. Mirrors server 0052.
//
// A drawer's cash-out limit: the most one cash-out for the owner or a store cost may take from it
// without a store owner; null for the default every drawer starts with. A store cost's receipt
// photo, as its mediaRef JSON.
import type { ClientMigration } from './types.js';

export const cashOutControlsMigration: ClientMigration = {
  version: 46,
  name: 'cash_out_controls',
  statements: [
    `ALTER TABLE money_accounts ADD COLUMN cash_out_limit INTEGER`,
    `ALTER TABLE money_entries ADD COLUMN receipt_json TEXT`,
  ],
};
