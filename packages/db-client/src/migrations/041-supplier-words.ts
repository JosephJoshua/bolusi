// Client migration 41 — each supplier's own words for parts (docs/ai.md).
//
// Mirrors server migration 0047. A nota line a person received a part by, folded, so that
// supplier's next nota matches the part at once.
import type { ClientMigration } from './types.js';

export const supplierWordsMigration: ClientMigration = {
  version: 41,
  name: 'supplier_words',
  statements: [
    `CREATE TABLE purchasing_supplier_words (
  supplier_id TEXT NOT NULL,
  word        TEXT NOT NULL,
  tenant_id   TEXT NOT NULL,
  item_id     TEXT NOT NULL,
  kept_by     TEXT NOT NULL,
  kept_at     INTEGER NOT NULL,
  PRIMARY KEY (supplier_id, word)
)`,
  ],
};
