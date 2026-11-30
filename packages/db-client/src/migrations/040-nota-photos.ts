// Client migration 40 — nota photos on purchase orders (docs/ai.md).
//
// Mirrors server migration 0046. A photo of the supplier's nota taken while receiving an order:
// evidence of what arrived, and what AI reads the order's lines from.
import type { ClientMigration } from './types.js';

export const notaPhotosMigration: ClientMigration = {
  version: 40,
  name: 'nota_photos',
  statements: [
    `CREATE TABLE purchasing_nota_photos (
  media_id     TEXT PRIMARY KEY,
  tenant_id    TEXT NOT NULL,
  store_id     TEXT NOT NULL,
  order_id     TEXT NOT NULL,
  media_sha256 TEXT NOT NULL,
  media_mime   TEXT NOT NULL,
  captured_at  INTEGER NOT NULL,
  added_by     TEXT NOT NULL,
  added_at     INTEGER NOT NULL
)`,
    `CREATE INDEX idx_purchasing_nota_photos_order ON purchasing_nota_photos (order_id)`,
  ],
};
