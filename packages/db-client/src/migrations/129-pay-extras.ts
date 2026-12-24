// Client migration 129: whose holiday each person's THR goes with, the THR and bonuses given, and
// the bonus a month's pay paid with the records it settled (`pay`). Mirrors server migration 0196.
import type { ClientMigration } from './types.js';

export const payExtrasMigration: ClientMigration = {
  version: 129,
  name: 'pay_extras',
  statements: [
    `CREATE TABLE pay_thr_terms (
  id        TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  store_id  TEXT NOT NULL,
  user_id   TEXT NOT NULL,
  holiday   TEXT NOT NULL,
  start_day TEXT NOT NULL,
  set_by    TEXT NOT NULL,
  set_at    INTEGER NOT NULL
)`,
    `CREATE INDEX idx_pay_thr_terms_user ON pay_thr_terms (store_id, user_id, set_at)`,
    `CREATE TABLE pay_extras (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  kind        TEXT NOT NULL,
  amount      INTEGER NOT NULL,
  account     TEXT,
  note        TEXT,
  holiday     TEXT,
  holiday_day TEXT,
  created_by  TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  voided_by   TEXT,
  voided_at   INTEGER,
  void_reason TEXT
)`,
    `CREATE INDEX idx_pay_extras_user ON pay_extras (store_id, user_id, created_at)`,
    `ALTER TABLE pay_payouts ADD COLUMN bonus INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE pay_payouts ADD COLUMN extras_json TEXT NOT NULL DEFAULT '[]'`,
  ],
};
