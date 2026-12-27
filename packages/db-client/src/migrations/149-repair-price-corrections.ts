// Client migration 149: a mistyped servisan price put right (`repair`). Mirrors server 0224.
//
// A corrected price line counts at its new amount and keeps the one it was first agreed at, with all
// that corrections took off it.
import type { ClientMigration } from './types.js';

export const repairPriceCorrectionsMigration: ClientMigration = {
  version: 149,
  name: 'repair_price_corrections',
  statements: [
    `ALTER TABLE repair_quote_lines ADD COLUMN typed_amount INTEGER`,
    `ALTER TABLE repair_quote_lines ADD COLUMN lowered_by INTEGER`,
  ],
};
