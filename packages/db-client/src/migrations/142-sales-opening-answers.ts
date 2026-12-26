// Client migration 142: whether a store had debts from before Bolusi to write down, as an owner
// answered ("Siapkan toko"); every answer is kept and the latest stands. Mirrors server migration
// 0210.
import type { ClientMigration } from './types.js';

export const salesOpeningAnswersMigration: ClientMigration = {
  version: 142,
  name: 'sales_opening_answers',
  statements: [
    `CREATE TABLE sales_opening_answers (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  none        INTEGER NOT NULL,
  answered_by TEXT NOT NULL,
  answered_at INTEGER NOT NULL
)`,
    `CREATE INDEX idx_sales_opening_answers_store ON sales_opening_answers (tenant_id, store_id, answered_at)`,
  ],
};
