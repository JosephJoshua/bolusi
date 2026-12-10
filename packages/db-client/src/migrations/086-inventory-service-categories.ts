// Client migration 86 — Jasa categories, sold with no stock (`inventory`). Mirrors server
// migration 0118.
import type { ClientMigration } from './types.js';

export const inventoryServiceCategoriesMigration: ClientMigration = {
  version: 86,
  name: 'inventory_service_categories',
  statements: [`ALTER TABLE inventory_categories ADD COLUMN service INTEGER NOT NULL DEFAULT 0`],
};
