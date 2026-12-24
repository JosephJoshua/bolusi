// Client migration 127: each person's week (days off, own start times) and the clocks added
// afterwards for who forgot (`pay`). Mirrors server migration 0194.
import type { ClientMigration } from './types.js';

export const paySchedulesMigration: ClientMigration = {
  version: 127,
  name: 'pay_schedules',
  statements: [
    `CREATE TABLE pay_schedules (
  id        TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  store_id  TEXT NOT NULL,
  user_id   TEXT NOT NULL,
  week_json TEXT NOT NULL,
  set_by    TEXT NOT NULL,
  set_at    INTEGER NOT NULL
)`,
    `CREATE INDEX idx_pay_schedules_store ON pay_schedules (store_id, set_at)`,
    `CREATE TABLE pay_clock_corrections (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  store_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  kind       TEXT NOT NULL,
  at         INTEGER NOT NULL,
  note       TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  voided_by  TEXT,
  voided_at  INTEGER
)`,
    `CREATE INDEX idx_pay_clock_corrections_store ON pay_clock_corrections (store_id, at)`,
  ],
};
