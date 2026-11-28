// Client migration 43 — an approved opname records how many stock changes it makes, so one whose
// changes did not all arrive shows in Perlu dicek.
//
// Mirrors server migration 0049. Opnames approved before it have none recorded.
import type { ClientMigration } from './types.js';

export const opnameAdjustedMigration: ClientMigration = {
  version: 43,
  name: 'opname_adjusted',
  statements: [`ALTER TABLE inventory_opnames ADD COLUMN adjusted INTEGER`],
};
