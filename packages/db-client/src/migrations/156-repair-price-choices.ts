// Client migration 156: a price line that is one of a few the customer picks from (`repair`). Mirrors
// server 0233.
import type { ClientMigration } from './types.js';

export const repairPriceChoicesMigration: ClientMigration = {
  version: 156,
  name: 'repair_price_choices',
  statements: [`ALTER TABLE repair_quote_lines ADD COLUMN choice_id TEXT`],
};
