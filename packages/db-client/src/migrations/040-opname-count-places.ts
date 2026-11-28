// Client migration 40 — an opname count is of a part's usable stock or of its Rusak pieces.
//
// Mirrors server migration 0046. Every count until now was of the usable stock.
import type { ClientMigration } from './types.js';

export const opnameCountPlacesMigration: ClientMigration = {
  version: 40,
  name: 'opname_count_places',
  statements: [
    `ALTER TABLE inventory_opname_counts ADD COLUMN place TEXT NOT NULL DEFAULT 'stock'`,
  ],
};
