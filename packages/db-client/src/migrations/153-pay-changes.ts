// Client migration 153: a commission correction taken away, someone's monthly kasbon cut changed
// for good, what they earned earlier in the year before PPh 21 was counted, and commission rates
// with a decimal. Mirrors server migration 0228.
import type { ClientMigration } from './types.js';

export const payChangesMigration: ClientMigration = {
  version: 153,
  name: 'pay_changes',
  statements: [
    // Commission rates may have a decimal: kept in whole tenths of a percent.
    ...['pay_terms', 'pay_store_rates', 'pay_store_sales_rates'].flatMap((table) => [
      `ALTER TABLE ${table} RENAME COLUMN commission_percent TO commission_tenths`,
      `UPDATE ${table} SET commission_tenths = commission_tenths * 10`,
    ]),
    `ALTER TABLE pay_adjustments ADD COLUMN voided_by TEXT`,
    `ALTER TABLE pay_adjustments ADD COLUMN voided_at INTEGER`,
    `ALTER TABLE pay_adjustments ADD COLUMN void_reason TEXT`,
    `CREATE TABLE pay_kasbon_cuts (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  installment INTEGER NOT NULL,
  set_by      TEXT NOT NULL,
  set_at      INTEGER NOT NULL
)`,
    `CREATE INDEX idx_pay_kasbon_cuts_user ON pay_kasbon_cuts (store_id, user_id, set_at)`,
    `CREATE TABLE pay_tax_openings (
  id        TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  store_id  TEXT NOT NULL,
  user_id   TEXT NOT NULL,
  year      TEXT NOT NULL,
  months    INTEGER NOT NULL,
  gross     INTEGER NOT NULL,
  pension   INTEGER NOT NULL,
  held      INTEGER NOT NULL,
  set_by    TEXT NOT NULL,
  set_at    INTEGER NOT NULL
)`,
    `CREATE INDEX idx_pay_tax_openings_user ON pay_tax_openings (store_id, user_id, year, set_at)`,
  ],
};
