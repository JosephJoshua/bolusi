// Client migration 111: recurring store costs and the months recorded or skipped for them
// (`money`). Mirrors server migration 0161.
import type { ClientMigration } from './types.js';

export const moneyRecurringCostsMigration: ClientMigration = {
  version: 111,
  name: 'money_recurring_costs',
  statements: [
    `CREATE TABLE money_recurring_costs (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  store_id   TEXT NOT NULL,
  name       TEXT NOT NULL,
  category   TEXT,
  amount     INTEGER NOT NULL,
  due_day    INTEGER NOT NULL,
  active     INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL
)`,
    `CREATE INDEX idx_money_recurring_costs_store ON money_recurring_costs (store_id)`,
    `CREATE TABLE money_recurring_settled (
  id           TEXT PRIMARY KEY,
  tenant_id    TEXT NOT NULL,
  store_id     TEXT NOT NULL,
  recurring_id TEXT NOT NULL,
  month        TEXT NOT NULL,
  entry_id     TEXT,
  settled_by   TEXT NOT NULL,
  settled_at   INTEGER NOT NULL
)`,
    `CREATE INDEX idx_money_recurring_settled_cost ON money_recurring_settled (recurring_id, month)`,
  ],
};
