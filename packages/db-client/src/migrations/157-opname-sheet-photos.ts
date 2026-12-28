// Client migration 157: photos of filled count sheets (docs/ai.md).
//
// Mirrors server migration 0234. The paper a stock opname's counts were read from, kept with it.
import type { ClientMigration } from './types.js';

export const opnameSheetPhotosMigration: ClientMigration = {
  version: 157,
  name: 'opname_sheet_photos',
  statements: [
    `CREATE TABLE inventory_opname_sheet_photos (
  media_id     TEXT PRIMARY KEY,
  tenant_id    TEXT NOT NULL,
  store_id     TEXT NOT NULL,
  opname_id    TEXT NOT NULL,
  sheet_id     TEXT NOT NULL,
  media_sha256 TEXT NOT NULL,
  media_mime   TEXT NOT NULL,
  captured_at  INTEGER NOT NULL,
  added_by     TEXT NOT NULL,
  added_at     INTEGER NOT NULL
)`,
    `CREATE INDEX idx_inventory_opname_sheet_photos_opname ON inventory_opname_sheet_photos (opname_id)`,
  ],
};
