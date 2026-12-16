// Client migration 102 — sums a year of history reads from indexes alone.
//
// Stock is the latest count plus every movement since (inventory queries `stockByPart`), and Kas's
// open balances look for receivables that are not square (money queries `openCandidates`). With the
// columns those sums read in the index, SQLite adds up a store's year without visiting a row each.
import type { ClientMigration } from './types.js';

export const yearReadIndexesMigration: ClientMigration = {
  version: 102,
  name: 'year_read_indexes',
  statements: [
    `DROP INDEX idx_inventory_movements_part`,
    `CREATE INDEX idx_inventory_movements_part ON inventory_movements (store_id, item_id, at, id, tenant_id, kind, place, from_place, qty, counted)`,
    `CREATE INDEX idx_money_lines_store_document ON money_lines (store_id, account, document_kind, document_id, debit, credit)`,
    `CREATE INDEX idx_money_entries_store_document ON money_entries (store_id, document_kind, document_id, kind)`,
  ],
};
