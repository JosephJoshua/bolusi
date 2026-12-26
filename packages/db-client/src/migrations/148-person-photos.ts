// Client migration 148: colleagues' profile photos as last fetched (product-scope.md, "Internal
// chat"), so a face shows with no connection. `body` is the small JPEG, sealed with the column
// cipher; `version` is the server's, which says when to fetch it again.
import type { ClientMigration } from './types.js';

export const personPhotosMigration: ClientMigration = {
  version: 148,
  name: 'person_photos',
  statements: [
    `CREATE TABLE person_photos (
      user_id TEXT PRIMARY KEY,
      version TEXT NOT NULL,
      body TEXT NOT NULL
    )`,
  ],
};
