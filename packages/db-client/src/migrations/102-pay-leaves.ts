// Client migration 102: leave in attendance, cuti, izin, sakit or libur from a store day for a
// number of days (`pay`). Mirrors server migration 0139.
import type { ClientMigration } from './types.js';

export const payLeavesMigration: ClientMigration = {
  version: 102,
  name: 'pay_leaves',
  statements: [
    `CREATE TABLE pay_leaves (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  store_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  kind       TEXT NOT NULL,
  from_day   TEXT NOT NULL,
  to_day     TEXT NOT NULL,
  note       TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  voided_by  TEXT,
  voided_at  INTEGER
)`,
    `CREATE INDEX idx_pay_leaves_store ON pay_leaves (store_id, from_day)`,
  ],
};
