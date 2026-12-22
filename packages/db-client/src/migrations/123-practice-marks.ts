// Client migration 123 — the lessons of Latihan each person has done (platform `practice_marks`).
// Mirrors server migration 0175.
import type { ClientMigration } from './types.js';

export const practiceMarksMigration: ClientMigration = {
  version: 123,
  name: 'practice_marks',
  statements: [
    `CREATE TABLE practice_marks (
  user_id   TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  mark      TEXT NOT NULL,
  marked_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, mark)
)`,
    `CREATE INDEX idx_practice_marks_tenant ON practice_marks (tenant_id, marked_at)`,
  ],
};
