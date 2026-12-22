// Client migration 125: automatic WhatsApp messages (`repair`). Mirrors server 0183.
//
// Whether each store's WhatsApp sends by itself and its monthly limit, and per servisan what the
// customer said about it and whether word that the phone is ready failed to reach them; a price change
// keeps on its own line when the customer was asked about it, or why the message failed.
import type { ClientMigration } from './types.js';

export const repairMessagesMigration: ClientMigration = {
  version: 125,
  name: 'repair_messages',
  statements: [
    `CREATE TABLE repair_store_messages (
  store_id      TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL,
  sends         INTEGER NOT NULL,
  monthly_limit INTEGER NOT NULL,
  updated_by    TEXT NOT NULL,
  updated_at    INTEGER NOT NULL
)`,
    `CREATE TABLE repair_ticket_messages (
  ticket_id     TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL,
  store_id      TEXT NOT NULL,
  agreed        INTEGER,
  failed_reason TEXT,
  failed_at     INTEGER
)`,
    `ALTER TABLE repair_quote_lines ADD COLUMN asked_at INTEGER`,
    `ALTER TABLE repair_quote_lines ADD COLUMN ask_failed TEXT`,
  ],
};
