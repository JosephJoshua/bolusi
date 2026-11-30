// Client migration 50 — the price list's margin check (docs/product-scope.md, "Repair price list").
//
// Mirrors server migration 0057. The owner's minimum margin on the list's prices, and for each row
// the part cost the owner last kept its price at, so only a further rise asks again.
import type { ClientMigration } from './types.js';

export const priceMarginsMigration: ClientMigration = {
  version: 50,
  name: 'price_margins',
  statements: [
    `CREATE TABLE repair_price_margin (
  tenant_id  TEXT PRIMARY KEY NOT NULL,
  percent    INTEGER,
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL
)`,
    `CREATE TABLE repair_price_costs_kept (
  price_id  TEXT PRIMARY KEY NOT NULL,
  tenant_id TEXT NOT NULL,
  cost      INTEGER NOT NULL,
  kept_by   TEXT NOT NULL,
  kept_at   INTEGER NOT NULL
)`,
  ],
};
