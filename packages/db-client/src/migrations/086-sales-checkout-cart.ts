// Client migration 86 — a cart opened for a QR payment keeps its customer, goods and discount, so another
// device of the store can ring it up. Mirrors server migration 0116.
import type { ClientMigration } from './types.js';

export const salesCheckoutCartMigration: ClientMigration = {
  version: 86,
  name: 'sales_checkout_cart',
  statements: [
    `ALTER TABLE sales_checkouts ADD COLUMN customer_id TEXT`,
    `ALTER TABLE sales_checkouts ADD COLUMN cart_json TEXT`,
  ],
};
