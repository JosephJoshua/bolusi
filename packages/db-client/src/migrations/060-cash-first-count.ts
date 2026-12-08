// Client migration 60 — a blind cash count's first figure. Mirrors server 0079.
//
// A counter who counts blind checks their figure against the drawer and, when it is off, may count
// once more; the first checked figure is kept with the count, so the owner sees both.
import type { ClientMigration } from './types.js';

export const cashFirstCountMigration: ClientMigration = {
  version: 60,
  name: 'cash_first_count',
  statements: [`ALTER TABLE money_entries ADD COLUMN first_counted INTEGER`],
};
