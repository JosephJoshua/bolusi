// Client migration 155: a price line that is one of a few the customer picks from (`repair`). Mirrors
// server 0232.
import type { ClientMigration } from './types.js';

export const repairPriceChoicesMigration: ClientMigration = {
  version: 155,
  name: 'repair_price_choices',
  statements: [`ALTER TABLE repair_quote_lines ADD COLUMN choice_id TEXT`],
};
