// Client migration 137: when a form asked the server to read a capture that no change names yet
// (core media/repository.ts `markReadingAsked`), so the upload queue sends it.
import type { ClientMigration } from './types.js';

export const mediaReadingAskedMigration: ClientMigration = {
  version: 137,
  name: 'media_reading_asked',
  statements: [`ALTER TABLE media_items ADD COLUMN reading_asked_at INTEGER`],
};
