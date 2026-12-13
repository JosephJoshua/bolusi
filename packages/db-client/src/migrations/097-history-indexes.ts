// Client migration 97 — indexes for reads a sale or a servisan makes, which got slower as history grew.
//
// - `operations (entity_id, type)`: rules read an entity's earlier ops of one type (the prices and
//   fees in force, whether a number was already minted), and lists ask which records Tanya AI drafted,
//   by entity id alone. The only op log index on entities leads with the entity type, so each of those reads
//   scanned the whole log. Mirrors server migration 0130.
// - `money_entries` and `money_lines` by document: what a servisan or a sale was charged and paid.
//   The document index had fewer matching columns than the store-wide ones, so SQLite (which has no
//   table statistics on a device) walked the store's whole book instead. Rebuilt with every column
//   those reads match on (and the order they list in), it is the one SQLite picks.
// - The same for what a sale or a count settles (`money_entries` by related entry), a servisan's
//   warranty claims (`repair_tickets` by the ticket claimed) and a customer's servisan.
// - The sale and supplier order counters, as migration 7 for servisan: "this device's next number"
//   is one seek instead of reading every sale, open QR cart or order. The expressions must match
//   `maxSaleCounter` (modules/sales/queries.ts) and `nextOrderNumberHandler`
//   (modules/purchasing/queries.ts) exactly or SQLite will not use the index. An order number is
//   also found by number when a device's number is checked as unused.
import type { ClientMigration } from './types.js';

const ORDER_COUNTER_SQL = `CASE WHEN length(order_number) BETWEEN 11 AND 16 AND substr(order_number, 8) NOT GLOB '*[^0-9]*' THEN CAST(substr(order_number, 8) AS INTEGER) END`;
const SALE_COUNTER_SQL = `CASE WHEN length(sale_number) BETWEEN 10 AND 15 AND substr(sale_number, 7) NOT GLOB '*[^0-9]*' THEN CAST(substr(sale_number, 7) AS INTEGER) END`;

export const historyIndexesMigration: ClientMigration = {
  version: 97,
  name: 'history_indexes',
  statements: [
    `CREATE INDEX idx_operations_entity_type ON operations (entity_id, type)`,
    `DROP INDEX idx_money_entries_document`,
    `CREATE INDEX idx_money_entries_document ON money_entries (document_id, document_kind, store_id, created_at)`,
    `DROP INDEX idx_money_lines_document`,
    `CREATE INDEX idx_money_lines_document ON money_lines (document_id, document_kind, account, store_id)`,
    `DROP INDEX idx_money_entries_related`,
    `CREATE INDEX idx_money_entries_related ON money_entries (related_entry_id, store_id, kind)`,
    `DROP INDEX idx_repair_tickets_customer`,
    `CREATE INDEX idx_repair_tickets_customer ON repair_tickets (customer_id, store_id)`,
    `DROP INDEX idx_repair_tickets_claim_of`,
    `CREATE INDEX idx_repair_tickets_claim_of ON repair_tickets (claim_of_ticket_id, store_id, created_at)`,
    `CREATE INDEX idx_sales_sales_device_counter ON sales_sales (tenant_id, store_id, substr(sale_number, 1, 6), ${SALE_COUNTER_SQL})`,
    `CREATE INDEX idx_sales_checkouts_device_counter ON sales_checkouts (tenant_id, store_id, substr(sale_number, 1, 6), ${SALE_COUNTER_SQL})`,
    `CREATE INDEX idx_purchasing_orders_number ON purchasing_orders (store_id, order_number)`,
    `CREATE INDEX idx_purchasing_orders_device_counter ON purchasing_orders (tenant_id, store_id, substr(order_number, 1, 7), ${ORDER_COUNTER_SQL})`,
  ],
};
