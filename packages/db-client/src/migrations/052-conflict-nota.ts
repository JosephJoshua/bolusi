// Client migration 52 — what a store cost's nota says, beside the conflict that flags it.
//
// Mirrors server migration 0062. Null for every conflict that is not a nota check.
import type { ClientMigration } from './types.js';

export const conflictNotaMigration: ClientMigration = {
  version: 52,
  name: 'conflict_nota',
  statements: [`ALTER TABLE conflicts ADD COLUMN nota_json TEXT`],
};
