// Client migration 130: what a bank keeps of each QRIS and card machine's payments, as the owner
// set it from a day on (`money`, "Biaya bank"). Mirrors server migration 0197.
import type { ClientMigration } from './types.js';

export const moneyFeeRatesMigration: ClientMigration = {
  version: 130,
  name: 'money_fee_rates',
  statements: [
    `CREATE TABLE money_fee_rates (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  store_id   TEXT,
  account_id TEXT NOT NULL,
  percent    INTEGER NOT NULL,
  free_up_to INTEGER NOT NULL,
  from_day   TEXT NOT NULL,
  set_by     TEXT NOT NULL,
  set_at     INTEGER NOT NULL
)`,
    `CREATE INDEX idx_money_fee_rates_account ON money_fee_rates (account_id, set_at)`,
  ],
};
