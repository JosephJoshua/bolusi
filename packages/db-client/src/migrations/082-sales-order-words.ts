// Client migration 82 — "Isi dari pesan": the words each buyer writes for an item, learned once a
// person matched them (`sales`). Mirrors server migration 0114.
import type { ClientMigration } from './types.js';

export const salesOrderWordsMigration: ClientMigration = {
  version: 82,
  name: 'sales_order_words',
  statements: [
    `CREATE TABLE sales_order_words (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  customer_id TEXT,
  said        TEXT NOT NULL,
  item_id     TEXT NOT NULL,
  set_by      TEXT NOT NULL,
  set_at      INTEGER NOT NULL
)`,
    `CREATE INDEX idx_sales_order_words_said ON sales_order_words (tenant_id, said, set_at)`,
  ],
};
