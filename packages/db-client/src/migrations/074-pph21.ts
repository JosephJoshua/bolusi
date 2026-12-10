// Client migration 74 — PPh 21 in Bayar gaji (`pay`): the business's setting, each person's PTKP
// status, and the tax on every payout (0 for payouts made before). Mirrors server migration 0104.
import type { ClientMigration } from './types.js';

export const pph21Migration: ClientMigration = {
  version: 74,
  name: 'pph21',
  statements: [
    `CREATE TABLE pay_tax_settings (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  enabled    INTEGER NOT NULL,
  set_by     TEXT NOT NULL,
  set_at     INTEGER NOT NULL
)`,
    `CREATE INDEX idx_pay_tax_settings_tenant ON pay_tax_settings (tenant_id, set_at)`,
    `CREATE TABLE pay_tax_terms (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  store_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  ptkp       TEXT NOT NULL,
  set_by     TEXT NOT NULL,
  set_at     INTEGER NOT NULL
)`,
    `CREATE INDEX idx_pay_tax_terms_user ON pay_tax_terms (store_id, user_id, set_at)`,
    `ALTER TABLE pay_payouts ADD COLUMN pph21 INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE pay_payouts ADD COLUMN tax_gross INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE pay_payouts ADD COLUMN tax_pension INTEGER NOT NULL DEFAULT 0`,
  ],
};
