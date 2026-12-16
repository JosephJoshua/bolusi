// Client migration 107 — smart reordering's owner settings per store (inventory/reorder.ts). Mirrors
// server migration 0137.
//
// Only the owner's own numbers are rows: arrival days for a supply source, the store's "Pesan tiap",
// and where a part is restocked from.
import type { ClientMigration } from './types.js';

export const inventoryReorderMigration: ClientMigration = {
  version: 107,
  name: 'inventory_reorder',
  statements: [
    `CREATE TABLE inventory_arrival_days (
  store_id    TEXT NOT NULL,
  source_kind TEXT NOT NULL,
  source_id   TEXT NOT NULL,
  tenant_id   TEXT NOT NULL,
  days        INTEGER NOT NULL,
  updated_by  TEXT NOT NULL,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (store_id, source_kind, source_id)
)`,
    `CREATE TABLE inventory_order_every (
  store_id   TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  days       INTEGER NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL
)`,
    `CREATE TABLE inventory_reorder_sources (
  store_id    TEXT NOT NULL,
  item_id     TEXT NOT NULL,
  tenant_id   TEXT NOT NULL,
  source_kind TEXT NOT NULL,
  source_id   TEXT NOT NULL,
  updated_by  TEXT NOT NULL,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (store_id, item_id)
)`,
  ],
};
