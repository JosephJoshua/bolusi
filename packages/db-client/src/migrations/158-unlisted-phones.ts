// Client migration 158: phones found without a slip in Cek HP (product-scope.md, "Servisan staff
// did not record").
//
// Mirrors server migration 0235, whose other tables stay on the server.
import type { ClientMigration } from './types.js';

export const unlistedPhonesMigration: ClientMigration = {
  version: 158,
  name: 'unlisted_phones',
  statements: [
    `CREATE TABLE repair_unlisted_phones (
  id           TEXT PRIMARY KEY,
  tenant_id    TEXT NOT NULL,
  store_id     TEXT NOT NULL,
  what         TEXT,
  media_id     TEXT,
  media_sha256 TEXT,
  media_mime   TEXT,
  found_by     TEXT NOT NULL,
  found_at     INTEGER NOT NULL
)`,
  ],
};
