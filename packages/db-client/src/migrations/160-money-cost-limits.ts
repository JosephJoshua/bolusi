// Client migration 160: one limit per store on what a person spends on its costs in a day, in place
// of a limit on each drawer (`money`). Mirrors server migration 0240.
import type { ClientMigration } from './types.js';

export const moneyCostLimitsMigration: ClientMigration = {
  version: 160,
  name: 'money_cost_limits',
  statements: [
    `CREATE TABLE money_cost_limits (
  store_id   TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  amount     INTEGER NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL
)`,
    `ALTER TABLE money_accounts DROP COLUMN cash_out_limit`,
  ],
};
