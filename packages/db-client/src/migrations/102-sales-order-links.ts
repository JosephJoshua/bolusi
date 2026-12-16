// Client migration 102 — "Link pesanan": a customer's standing order link in one store, the code
// a reseller orders with. Mirrors server migration 0138.
import type { ClientMigration } from './types.js';

export const salesOrderLinksMigration: ClientMigration = {
  version: 102,
  name: 'sales_order_links',
  statements: [
    `CREATE TABLE sales_order_links (
  customer_id TEXT NOT NULL,
  tenant_id   TEXT NOT NULL,
  store_id    TEXT NOT NULL,
  code        TEXT,
  nonce       TEXT,
  set_by      TEXT NOT NULL,
  set_at      INTEGER NOT NULL,
  PRIMARY KEY (customer_id, store_id)
)`,
  ],
};
