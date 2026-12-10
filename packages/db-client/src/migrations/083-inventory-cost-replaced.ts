// Client migration 83 — the price a delivery's cost replaced, and who gave it (the bill wins over a
// price typed at receiving). Mirrors server migration 0115.
import type { ClientMigration } from './types.js';

export const inventoryCostReplacedMigration: ClientMigration = {
  version: 83,
  name: 'inventory_cost_replaced',
  statements: [
    `ALTER TABLE inventory_costs ADD COLUMN replaced_cost INTEGER`,
    `ALTER TABLE inventory_costs ADD COLUMN replaced_by TEXT`,
  ],
};
