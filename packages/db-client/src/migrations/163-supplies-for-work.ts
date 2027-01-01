// Client migration 163: who took the cash for repair supplies (product-scope.md, "Supplies for repair
// work"). Mirrors server migration 0244.
import type { ClientMigration } from './types.js';

export const suppliesForWorkMigration: ClientMigration = {
  version: 163,
  name: 'supplies_for_work',
  statements: [`ALTER TABLE money_entries ADD COLUMN taken_by TEXT`],
};
