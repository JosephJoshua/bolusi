// Client migration 50 — the main owner's own search words (platform `search_words`).
//
// Mirrors server migration 0057. One row per business, replaced whole by each
// `platform.search_words_changed`; every search on the device reads it (core shopSynonyms).
import type { ClientMigration } from './types.js';

export const searchWordsMigration: ClientMigration = {
  version: 50,
  name: 'search_words',
  statements: [
    `CREATE TABLE search_words (
  tenant_id   TEXT NOT NULL PRIMARY KEY,
  groups_json TEXT NOT NULL,
  updated_by  TEXT NOT NULL,
  updated_at  INTEGER NOT NULL
)`,
  ],
};
