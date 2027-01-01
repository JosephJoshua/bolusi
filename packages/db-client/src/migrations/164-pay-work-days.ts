// Client migration 164: one day of a person set apart from their week (`pay`): a swapped day off, or
// another start time. Mirrors server migration 0245.
import type { ClientMigration } from './types.js';

export const payWorkDaysMigration: ClientMigration = {
  version: 164,
  name: 'pay_work_days',
  statements: [
    `CREATE TABLE pay_work_days (
  id        TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  store_id  TEXT NOT NULL,
  user_id   TEXT NOT NULL,
  day       TEXT NOT NULL,
  work_json TEXT NOT NULL,
  set_by    TEXT NOT NULL,
  set_at    INTEGER NOT NULL
)`,
    `CREATE INDEX idx_pay_work_days_store ON pay_work_days (store_id, set_at)`,
  ],
};
