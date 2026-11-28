// Client migration 43 — who made the changes a conflict is about, so none of them marks it checked.
//
// Mirrors server migration 0049. Null on a conflict detected before the server named them.
import type { ClientMigration } from './types.js';

export const conflictAuthorsMigration: ClientMigration = {
  version: 43,
  name: 'conflict_authors',
  statements: [`ALTER TABLE conflicts ADD COLUMN authors_json TEXT`],
};
