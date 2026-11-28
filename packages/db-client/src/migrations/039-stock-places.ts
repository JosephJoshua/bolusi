// Client migration 39 — stock places: a store's usable stock and its "Rusak" (damaged) parts.
//
// Mirrors server migration 0043. Every movement until now was of the usable stock. A move between
// places is one movement: into `place`, out of `from_place`.
import type { ClientMigration } from './types.js';

export const stockPlacesMigration: ClientMigration = {
  version: 39,
  name: 'stock_places',
  statements: [
    `ALTER TABLE inventory_movements ADD COLUMN place TEXT NOT NULL DEFAULT 'stock'`,
    `ALTER TABLE inventory_movements ADD COLUMN from_place TEXT`,
  ],
};
