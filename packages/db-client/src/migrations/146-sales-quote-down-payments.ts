// Client migration 146: which payments on a buyer's deposit ("Titipan") were left for which quote
// ("Terima DP"). Mirrors server migration 0215.
// And on a swap ("Tukar barang"), which pieces were replaced by the same product, so their paket
// stays, and what of its saving the new sale takes off itself.
import type { ClientMigration } from './types.js';

export const salesQuoteDownPaymentsMigration: ClientMigration = {
  version: 146,
  name: 'sales_quote_down_payments',
  statements: [
    `CREATE TABLE sales_quote_down_payments (
  entry_id  TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  store_id  TEXT NOT NULL,
  quote_id  TEXT NOT NULL
)`,
    `CREATE INDEX idx_sales_quote_down_payments_quote ON sales_quote_down_payments (tenant_id, quote_id)`,
    `ALTER TABLE sales_returns ADD COLUMN kept TEXT`,
    `ALTER TABLE sales_returns ADD COLUMN swap_saving TEXT`,
  ],
};
