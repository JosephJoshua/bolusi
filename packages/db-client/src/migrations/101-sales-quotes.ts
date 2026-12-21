// Client migration 101 — "Penawaran": goods priced for a named customer before they buy, and the
// quote a sale was made from (`sales`). Mirrors server migration 0137.
import type { ClientMigration } from './types.js';

export const salesQuotesMigration: ClientMigration = {
  version: 101,
  name: 'sales_quotes',
  statements: [
    `CREATE TABLE sales_quotes (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL,
  store_id        TEXT NOT NULL,
  quote_number    TEXT NOT NULL,
  customer_id     TEXT NOT NULL,
  category_id     TEXT NOT NULL,
  origin          TEXT NOT NULL,
  total           INTEGER NOT NULL,
  discount        INTEGER NOT NULL,
  discount_reason TEXT,
  pakets_json     TEXT NOT NULL,
  valid_until     INTEGER NOT NULL,
  note            TEXT,
  delivery        TEXT,
  written_by      TEXT NOT NULL,
  written_at      INTEGER NOT NULL,
  agreed_at       INTEGER,
  cancelled_by    TEXT,
  cancelled_at    INTEGER,
  cancel_reason   TEXT
)`,
    `CREATE INDEX idx_sales_quotes_number ON sales_quotes (store_id, quote_number)`,
    `CREATE INDEX idx_sales_quotes_written ON sales_quotes (tenant_id, store_id, written_at)`,
    `CREATE TABLE sales_quote_lines (
  quote_id   TEXT NOT NULL,
  tenant_id  TEXT NOT NULL,
  store_id   TEXT NOT NULL,
  position   INTEGER NOT NULL,
  item_id    TEXT NOT NULL,
  name       TEXT NOT NULL,
  qty        INTEGER NOT NULL,
  unit_price INTEGER NOT NULL,
  PRIMARY KEY (quote_id, position)
)`,
    `ALTER TABLE sales_sales ADD COLUMN quote_id TEXT`,
    `CREATE INDEX idx_sales_sales_quote ON sales_sales (quote_id)`,
  ],
};
