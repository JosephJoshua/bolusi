// Client migration 99 — a drawer's book summed from its index alone.
//
// Kas reads what is in a drawer by adding up every line it ever had (money rules `drawerTotal`).
// With the amounts in the index SQLite adds them up without visiting a row each, which keeps the
// drawer, its counts and every cash move quick on a phone after years of sales.
import type { ClientMigration } from './types.js';

export const drawerBookIndexMigration: ClientMigration = {
  version: 99,
  name: 'drawer_book_index',
  statements: [
    `DROP INDEX idx_money_lines_store_account`,
    `CREATE INDEX idx_money_lines_store_account ON money_lines (store_id, account, at, debit, credit)`,
  ],
};
