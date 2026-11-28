// Client migration 37 — expense and other-income categories (Kas as the shared money ledger).
//
// Mirrors server migration 0041. The business keeps one list of each kind; a cash move names its
// category. The money projection rebuild this upgrade triggers fills `category` from the ops.
import type { ClientMigration } from './types.js';

export const moneyCategoriesMigration: ClientMigration = {
  version: 37,
  name: 'money_categories',
  statements: [
    `CREATE TABLE money_categories (
      tenant_id  TEXT NOT NULL,
      kind       TEXT NOT NULL,
      items_json TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (tenant_id, kind)
    )`,
    `ALTER TABLE money_entries ADD COLUMN category TEXT`,
  ],
};
