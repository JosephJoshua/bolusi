// Client migration 110 — a media item may be a `document` (a PDF in the staff chat). SQLite
// cannot change a CHECK in place, so the table is rebuilt with the same columns and every row
// carried over; nothing refers to it by foreign key.
//
// Mirrors server migration 0151.
import type { ClientMigration } from './types.js';

export const mediaDocumentMigration: ClientMigration = {
  version: 110,
  name: 'media_document',
  statements: [
    `CREATE TABLE media_items_next (
  id                        TEXT PRIMARY KEY,
  tenant_id                 TEXT NOT NULL,
  store_id                  TEXT,
  captured_by_user_id       TEXT NOT NULL,
  device_id                 TEXT NOT NULL,
  type                      TEXT NOT NULL CHECK (type IN ('image','video','signature','audio','document')),
  mime_type                 TEXT NOT NULL,
  byte_size                 INTEGER NOT NULL,
  sha256                    TEXT NOT NULL,
  captured_at               INTEGER NOT NULL,
  location                  TEXT,
  local_path                TEXT,
  attached_to_operation_id  TEXT,
  upload_status             TEXT NOT NULL DEFAULT 'pending'
                              CHECK (upload_status IN ('pending','uploading','uploaded','failed')),
  chunk_size                INTEGER,
  chunks_total              INTEGER,
  upload_attempts           INTEGER NOT NULL DEFAULT 0,
  next_attempt_at           INTEGER,
  last_error_code           TEXT,
  last_error_message        TEXT,
  uploaded_at               INTEGER
)`,
    `INSERT INTO media_items_next SELECT * FROM media_items`,
    `DROP TABLE media_items`,
    `ALTER TABLE media_items_next RENAME TO media_items`,
    `CREATE INDEX idx_media_items_queue ON media_items (upload_status)
  WHERE upload_status <> 'uploaded'`,
  ],
};
