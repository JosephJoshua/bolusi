// Client migration 73 — BPJS in Bayar gaji (`pay`): the business's setting, each person's
// programmes, and the shares on every payout (0 for payouts made before). Mirrors server migration
// 0103.
import type { ClientMigration } from './types.js';

export const bpjsMigration: ClientMigration = {
  version: 73,
  name: 'bpjs',
  statements: [
    `CREATE TABLE pay_bpjs_settings (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  enabled    INTEGER NOT NULL,
  rates_json TEXT NOT NULL,
  set_by     TEXT NOT NULL,
  set_at     INTEGER NOT NULL
)`,
    `CREATE INDEX idx_pay_bpjs_settings_tenant ON pay_bpjs_settings (tenant_id, set_at)`,
    `CREATE TABLE pay_bpjs_terms (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL,
  store_id        TEXT NOT NULL,
  user_id         TEXT NOT NULL,
  programmes_json TEXT NOT NULL,
  wage            INTEGER,
  set_by          TEXT NOT NULL,
  set_at          INTEGER NOT NULL
)`,
    `CREATE INDEX idx_pay_bpjs_terms_user ON pay_bpjs_terms (store_id, user_id, set_at)`,
    `ALTER TABLE pay_payouts ADD COLUMN bpjs INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE pay_payouts ADD COLUMN bpjs_store INTEGER NOT NULL DEFAULT 0`,
  ],
};
