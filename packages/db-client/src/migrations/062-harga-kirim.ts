// Client migration 62 — harga kirim at a Gudang (product-scope.md, "Gudang"; owner decision
// 2026-12-09): the Gudang's markup per category, and an owner's price per part on a Kiriman.
//
// Mirrors server migration 0086. Both are read with "Lihat harga beli" at the Gudang, so only
// devices whose people all see its costs hold them.
import type { ClientMigration } from './types.js';

export const hargaKirimMigration: ClientMigration = {
  version: 62,
  name: 'harga_kirim',
  statements: [
    `CREATE TABLE inventory_markups (
  store_id    TEXT NOT NULL,
  category_id TEXT NOT NULL,
  tenant_id   TEXT NOT NULL,
  percent     INTEGER NOT NULL,
  updated_by  TEXT NOT NULL,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (store_id, category_id)
)`,
    `CREATE TABLE inventory_transfer_prices (
  transfer_id TEXT NOT NULL,
  item_id     TEXT NOT NULL,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  unit_price  INTEGER NOT NULL,
  updated_by  TEXT NOT NULL,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (transfer_id, item_id)
)`,
  ],
};
