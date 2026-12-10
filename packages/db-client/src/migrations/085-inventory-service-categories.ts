// Client migration 85 — Jasa categories, sold with no stock (`inventory`). Mirrors server
// migration 0117.
import type { ClientMigration } from './types.js';

export const inventoryServiceCategoriesMigration: ClientMigration = {
  version: 85,
  name: 'inventory_service_categories',
  statements: [`ALTER TABLE inventory_categories ADD COLUMN service INTEGER NOT NULL DEFAULT 0`],
};
