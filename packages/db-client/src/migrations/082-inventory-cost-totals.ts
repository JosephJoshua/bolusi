// Client migration 82 — exact unit costs (`inventory`): what all the pieces of a receipt cost, when
// its bill's ongkir does not split into whole rupiah a piece. Mirrors server migration 0114.
import type { ClientMigration } from './types.js';

export const inventoryCostTotalsMigration: ClientMigration = {
  version: 82,
  name: 'inventory_cost_totals',
  statements: [`ALTER TABLE inventory_costs ADD COLUMN total_cost INTEGER`],
};
