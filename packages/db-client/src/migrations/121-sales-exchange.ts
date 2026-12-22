// Client migration 121: "Tukar barang" (`sales`): the sale of the goods taken instead of a return's
// pieces. Mirrors server migration 0176.
import type { ClientMigration } from './types.js';

export const salesExchangeMigration: ClientMigration = {
  version: 121,
  name: 'sales_exchange',
  statements: [
    `ALTER TABLE sales_returns ADD COLUMN exchange_sale_id TEXT`,
    `CREATE INDEX idx_sales_returns_exchange ON sales_returns (exchange_sale_id)`,
  ],
};
